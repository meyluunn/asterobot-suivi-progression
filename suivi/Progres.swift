// L'évolution du personnage ou d'un métier : XP et niveaux gagnés, et pour un
// métier ce qui a été récolté et fabriqué, par heure, jour, semaine, mois ou
// année. Les anciennes lignes viennent des fichiers rangés par la tâche de
// sauvegarde, les plus récentes de la mémoire du bot.
import Charts
import SwiftUI

struct TrancheXP: Identifiable { var id: Int; var debut: Date; var fin: Date; var xp = 0.0; var niveaux = 0.0 }
struct LigneProgres: Identifiable { var id: String; var label: String; var icon: Int?; var job: Int?; var total: Double; var symbole: String }

struct BilanProgres {
    var bornes: [Date] = []
    var tranches: [TrancheXP] = []
    var lignes: [Mouvement] = []

    init() {}
    // metier nil : le personnage.
    init(_ tout: [Mouvement], metier: Int?, pas: Pas, recul: Int) {
        bornes = pas.bornes(recul)
        tranches = zip(bornes, bornes.dropFirst()).enumerated().map { TrancheXP(id: $0, debut: $1.0, fin: $1.1) }
        guard let a = bornes.first, let z = bornes.last else { return }
        lignes = tout.filter { m in
            m.heure >= a && m.heure < z && (metier == nil ? (m.kind == "xp" || m.kind == "niveau" || m.kind == "metier-niveau") : m.job == metier)
        }
        for m in lignes {
            guard let i = tranches.lastIndex(where: { $0.debut <= m.heure }) else { continue }
            if m.kind == "xp" || m.kind == "metier-xp" { tranches[i].xp += m.amount }
            if (metier == nil && m.kind == "niveau") || (metier != nil && m.kind == "metier-niveau") { tranches[i].niveaux += m.amount }
        }
    }

    func dans(_ tranche: Int?) -> [Mouvement] {
        guard let tranche, tranches.indices.contains(tranche) else { return lignes }
        let t = tranches[tranche]
        return lignes.filter { $0.heure >= t.debut && $0.heure < t.fin }
    }

    func total(_ genre: String, _ tranche: Int?) -> Double { dans(tranche).filter { $0.kind == genre }.reduce(0) { $0 + $1.amount } }

    // Les lignes d'un genre, regroupées par objet ou par libellé.
    func postes(_ genre: String, _ tranche: Int?, symbole: String) -> [LigneProgres] {
        var par: [String: LigneProgres] = [:]
        for m in dans(tranche) where m.kind == genre {
            let cle = "\(m.item ?? 0)|\(m.label)"
            var p = par[cle] ?? LigneProgres(id: cle, label: m.label, icon: m.icon, job: m.job, total: 0, symbole: symbole)
            p.total += m.amount
            par[cle] = p
        }
        return par.values.sorted { ($0.total, $0.id) > ($1.total, $1.id) }
    }

    // Les niveaux atteints, du plus récent au plus ancien.
    func niveaux(_ genre: String, _ tranche: Int?) -> [Mouvement] {
        dans(tranche).filter { $0.kind == genre }.sorted { $0.date > $1.date }
    }
}

struct PageProgres: View {
    @ObservedObject var modele: Modele
    var metier: Int?
    @State private var pas: Pas = .jour
    @State private var recul = 0
    @State private var choisie: Int?
    @State private var bilan = BilanProgres()

    private var nomMetier: String? { metier.map { nomsMetiers[$0] ?? "Métier \($0)" } }
    private var niveauActuel: Int? {
        if let metier { return modele.metiers.first { $0.jobId == metier }?.level }
        return modele.vue.level
    }

    var body: some View {
        let genreNiveau = metier == nil ? "niveau" : "metier-niveau"
        let genreXP = metier == nil ? "xp" : "metier-xp"
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                TitrePage(titre: nomMetier.map { "Évolution : \($0)" } ?? "Évolution de \(modele.vue.name ?? "mon personnage")") { modele.page = .tableau }
                if let metier { Vignette(image: Images.metier(metier), genre: "metier", taille: 26) }
                Spacer()
                autresMetiers
            }
            FiltresAdaptatifs(espace: 7) {
                HStack(spacing: 4) {
                    ForEach(Pas.allCases) { p in Puce(texte: p.rawValue, symbole: nil, actif: p == pas) { pas = p; recul = 0 } }
                }
                HStack(spacing: 7) {
                    Bouton(image: "chevron.left", aide: "Période précédente") { recul += 1 }
                    Text(pas.periode(pas.bornes(recul))).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre).frame(minWidth: 130)
                    Bouton(image: "chevron.right", aide: "Période suivante") { recul = max(0, recul - 1) }.disabled(recul == 0).opacity(recul == 0 ? 0.35 : 1)
                    if recul > 0 { Puce(texte: "Maintenant", symbole: nil, actif: false) { recul = 0 } }
                }
                if let premier = modele.avancees.last { Text("Suivi depuis le \(dateFr(Date(timeIntervalSince1970: premier.hour / 1000), "d MMMM yyyy"))").font(.system(size: 11)).foregroundStyle(douce) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 12) {
                Tuile(titre: "Niveaux gagnés", valeur: signe(bilan.total(genreNiveau, choisie)), marque: or)
                Tuile(titre: "XP gagnée", valeur: signe(bilan.total(genreXP, choisie)), marque: bleuGain)
                if metier != nil {
                    Tuile(titre: "Récolté", valeur: nombre(bilan.total("recolte", choisie)), marque: .green)
                    Tuile(titre: "Fabriqué", valeur: nombre(bilan.total("fabrication", choisie)), marque: orangeDepense)
                } else {
                    Tuile(titre: "Niveau actuel", valeur: niveauActuel.map(String.init) ?? "–", marque: nil)
                }
            }
            HStack(spacing: 12) {
                Carte(titre: "XP par \(pas.rawValue.lowercased())", note: "Clique sur une colonne pour voir son détail") {
                    if bilan.lignes.isEmpty { vide } else { GraphiqueXP(bilan: bilan, pas: pas, choisie: $choisie) }
                }
                Carte(titre: titreDetail, note: nil) {
                    ScrollView { detail(genreNiveau) }.scrollIndicators(.automatic)
                }
                .overlay(alignment: .topTrailing) {
                    if choisie != nil { Button("Tout afficher") { choisie = nil }.buttonStyle(.plain).font(.system(size: 11, weight: .medium)).foregroundStyle(douce).padding(14) }
                }
                .frame(minWidth: 240, idealWidth: 370, maxWidth: 370)
            }
        }
        .onAppear(perform: calculer)
        .onChange(of: modele.avancees) { calculer() }
        .onChange(of: metier) { choisie = nil; calculer() }
        .onChange(of: pas) { choisie = nil; calculer() }
        .onChange(of: recul) { choisie = nil; calculer() }
        .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { _ in calculer() }
    }

    // Passer d'un métier à l'autre, ou au personnage, sans revenir au tableau.
    private var autresMetiers: some View {
        Menu {
            Button("Personnage") { modele.page = .progres(nil) }
            Divider()
            ForEach(modele.metiers, id: \.jobId) { m in
                Button("\(nomsMetiers[m.jobId] ?? "Métier \(m.jobId)") (niveau \(m.level))") { modele.page = .progres(m.jobId) }
            }
        } label: {
            Text(nomMetier ?? "Personnage").font(.system(size: 12, weight: .semibold))
        }
        .menuStyle(.button).fixedSize().help("Voir un autre métier, ou le personnage")
    }

    @ViewBuilder private func detail(_ genreNiveau: String) -> some View {
        let niveaux = bilan.niveaux(genreNiveau, choisie)
        let recoltes = bilan.postes("recolte", choisie, symbole: "leaf.fill")
        let fabriques = bilan.postes("fabrication", choisie, symbole: "hammer.fill")
        let metiers = metier == nil ? bilan.postes("metier-niveau", choisie, symbole: "wrench.and.screwdriver.fill") : []
        LazyVStack(alignment: .leading, spacing: 9) {
            if niveaux.isEmpty && recoltes.isEmpty && fabriques.isEmpty && metiers.isEmpty {
                Text("Rien ici.").font(.system(size: 12)).foregroundStyle(douce)
            }
            if !niveaux.isEmpty {
                sousTitre("Niveaux atteints")
                ForEach(niveaux) { m in
                    LigneDetail(icone: nil, symbole: "arrow.up.circle.fill", couleur: or, texte: m.label, valeur: dateFr(m.heure, pas == .heure ? "H'h'" : "d MMM, H'h'"))
                }
            }
            if !metiers.isEmpty {
                sousTitre("Métiers")
                ForEach(metiers) { p in
                    LigneDetail(image: Images.metier(p.job), symbole: p.symbole, couleur: or, texte: p.label, valeur: nil)
                }
            }
            if !recoltes.isEmpty {
                sousTitre("Récolté")
                ForEach(recoltes) { p in LigneDetail(icone: p.icon, symbole: p.symbole, couleur: .green, texte: p.label, valeur: "× \(nombre(p.total))") }
            }
            if !fabriques.isEmpty {
                sousTitre("Fabriqué")
                ForEach(fabriques) { p in LigneDetail(icone: p.icon, symbole: p.symbole, couleur: orangeDepense, texte: p.label, valeur: "× \(nombre(p.total))") }
            }
        }
    }

    private func sousTitre(_ t: String) -> some View {
        Text(t).font(.system(size: 11, weight: .semibold)).foregroundStyle(douce).padding(.top, 4)
    }

    private var titreDetail: String {
        guard let i = choisie, bilan.tranches.indices.contains(i) else { return "Détail de la période" }
        return pas.long(bilan.tranches[i].debut, bilan.tranches[i].fin)
    }

    private var vide: some View {
        VStack(spacing: 8) {
            Image(systemName: "chart.bar.xaxis").font(.system(size: 30)).foregroundStyle(.white.opacity(0.22))
            Text(modele.avancees.isEmpty ? "Le suivi commencera dès que le bot gagnera de l'XP, avec la version 0.26 du script." : "Rien ici. Change de période.")
                .font(.system(size: 12)).foregroundStyle(douce).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func calculer() {
        bilan = BilanProgres(modele.avancees, metier: metier, pas: pas, recul: recul)
    }
}

struct LigneDetail: View {
    var icone: Int? = nil
    var image: NSImage? = nil
    var symbole: String
    var couleur: Color
    var texte: String
    var valeur: String?

    init(icone: Int?, symbole: String, couleur: Color, texte: String, valeur: String?) {
        self.icone = icone; self.symbole = symbole; self.couleur = couleur; self.texte = texte; self.valeur = valeur
    }
    init(image: NSImage?, symbole: String, couleur: Color, texte: String, valeur: String?) {
        self.image = image; self.symbole = symbole; self.couleur = couleur; self.texte = texte; self.valeur = valeur
    }

    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(.white.opacity(0.07))
                if let i = image ?? Images.objet(icone) { Image(nsImage: i).resizable().interpolation(.high).scaledToFit().padding(3) }
                else { Image(systemName: symbole).font(.system(size: 13, weight: .semibold)).foregroundStyle(couleur) }
            }
            .frame(width: 30, height: 30).accessibilityHidden(true)
            Text(texte).font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1)
            Spacer(minLength: 6)
            if let valeur { Text(valeur).font(.system(size: 12, weight: .semibold, design: .rounded)).monospacedDigit().foregroundStyle(encre).fixedSize() }
        }
        .help(texte)
        .accessibilityElement(children: .combine)
    }
}

struct GraphiqueXP: View {
    var bilan: BilanProgres
    var pas: Pas
    @Binding var choisie: Int?
    @State private var survol: Int?

    var body: some View {
        let n = bilan.tranches.count
        let plafond = max(1, bilan.tranches.map(\.xp).max() ?? 1)
        Chart {
            ForEach(bilan.tranches) { t in
                let force = (survol ?? choisie) == nil || (survol ?? choisie) == t.id ? 1.0 : 0.42
                if t.xp > 0 {
                    BarMark(x: .value("Période", String(t.id)), yStart: .value("XP", 0), yEnd: .value("XP", t.xp), width: .fixed(n > 26 ? 13 : n > 14 ? 17 : 24))
                        .clipShape(UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4))
                        .foregroundStyle(bleuGain.opacity(force))
                        .annotation(position: .top, spacing: 2) {
                            if t.niveaux > 0 { Text("+\(nombre(t.niveaux))").font(.system(size: 9, weight: .bold, design: .rounded)).foregroundStyle(or) }
                        }
                }
            }
            if let i = survol ?? choisie, bilan.tranches.indices.contains(i) {
                let t = bilan.tranches[i]
                RuleMark(x: .value("Période", String(i))).foregroundStyle(.clear)
                    .annotation(position: .top, spacing: 0, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(pas.long(t.debut, t.fin)).font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
                            Text("\(signe(t.xp)) XP").font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(encre)
                            if t.niveaux > 0 { Text("\(signe(t.niveaux)) niveau\(t.niveaux > 1 ? "x" : "")").font(.system(size: 11, weight: .semibold)).foregroundStyle(or) }
                        }
                        .padding(9)
                        .background(Color(red: 0.17, green: 0.18, blue: 0.25), in: RoundedRectangle(cornerRadius: 10))
                        .allowsHitTesting(false)
                    }
            }
        }
        .chartXScale(domain: (0..<n).map(String.init))
        .chartYScale(domain: 0...plafond * 1.15)
        .chartLegend(.hidden)
        .chartXAxis {
            AxisMarks(values: stride(from: 0, to: n, by: pas.espace).map(String.init)) { v in
                AxisValueLabel(centered: true, collisionResolution: .disabled) {
                    if let i = v.as(String.self).flatMap(Int.init), bilan.tranches.indices.contains(i) {
                        Text(pas.court(bilan.tranches[i].debut)).font(.system(size: 10)).foregroundStyle(douce).fixedSize()
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 5)) { v in
                AxisGridLine(stroke: StrokeStyle(lineWidth: 1)).foregroundStyle(.white.opacity(0.07))
                AxisValueLabel {
                    if let y = v.as(Double.self) { Text(compact(y)).font(.system(size: 10)).monospacedDigit().foregroundStyle(douce) }
                }
            }
        }
        .chartOverlay { proxy in
            GeometryReader { g in
                Rectangle().fill(.clear).contentShape(Rectangle())
                    .onContinuousHover { phase in
                        if case .active(let p) = phase { survol = colonne(p, proxy, g) } else { survol = nil }
                    }
                    .onTapGesture { p in
                        let i = colonne(p, proxy, g)
                        choisie = i == choisie ? nil : i
                    }
            }
        }
        .accessibilityLabel("XP gagnée, \(pas.periode(bilan.bornes))")
    }

    private func colonne(_ p: CGPoint, _ proxy: ChartProxy, _ g: GeometryProxy) -> Int? {
        guard let cadre = proxy.plotFrame.map({ g[$0] }), cadre.contains(p),
              let x: String = proxy.value(atX: p.x - cadre.minX), let i = Int(x) else { return nil }
        return bilan.tranches.indices.contains(i) ? i : nil
    }
}
