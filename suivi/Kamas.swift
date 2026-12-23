// Le suivi des kamas : ce qui en rapporte et ce qui en coûte, par heure, jour,
// semaine ou mois. Les anciens mouvements viennent des fichiers rangés par la
// tâche de sauvegarde, les plus récents de la mémoire du bot.
import Charts
import SwiftUI

protocol EntreeJournal: Codable, Identifiable where ID == String {
    var date: Double { get }
}

struct Mouvement: EntreeJournal, Hashable {
    var id: String; var hour: Double; var date: Double; var kind: String; var label: String
    var amount: Double; var count: Int; var icon: Int?
    // Seulement dans le journal de la progression.
    var job: Int?; var item: Int?
    var heure: Date { Date(timeIntervalSince1970: hour / 1000) }
}
struct Livre<Entree: EntreeJournal>: Codable { var ops: [Entree] }
private struct Mois<Entree: EntreeJournal>: Codable { var ops: [String: Entree] }

struct Genre: Hashable, Identifiable {
    var id: String; var nom: String; var symbole: String
    static let tous = [
        Genre(id: "combat", nom: "Combats", symbole: "bolt.fill"),
        Genre(id: "vente", nom: "Ventes", symbole: "tag.fill"),
        Genre(id: "achat", nom: "Achats", symbole: "cart.fill"),
        Genre(id: "taxe", nom: "Taxes", symbole: "percent"),
        Genre(id: "zaap", nom: "Zaaps", symbole: "sparkles"),
        Genre(id: "succes", nom: "Succès", symbole: "trophy.fill"),
        Genre(id: "banque", nom: "Banque", symbole: "building.columns.fill"),
        Genre(id: "arret", nom: "Hors du bot", symbole: "moon.fill"),
        Genre(id: "autre", nom: "Autres", symbole: "ellipsis"),
    ]
    // Un genre inconnu, d'une version plus récente du script, va dans « Autres ».
    static func de(_ id: String) -> Genre { tous.first { $0.id == id } ?? tous[tous.count - 1] }
}

// Lit les fichiers d'un personnage, seulement ceux qui ont changé.
final class Archives<Entree: EntreeJournal> {
    private var qui = ""
    private var lus: [String: (Date, [String: Entree])] = [:]
    let dossier: String
    init(_ dossier: String = ProcessInfo.processInfo.environment["SUIVI_KAMAS"] ?? dossierDonnees + "/kamas") { self.dossier = dossier }

    func lire(_ id: String, recents: [Entree]) -> [Entree] {
        if id != qui { qui = id; lus = [:] }
        // L'identifiant vient de la mémoire du bot : seulement des chiffres.
        guard !id.isEmpty, id.allSatisfy({ $0.isASCII && $0.isNumber }) else { return recents }
        let base = "\(dossier)/\(id)"
        for nom in (try? FileManager.default.contentsOfDirectory(atPath: base)) ?? [] where nom.hasSuffix(".json") {
            let chemin = "\(base)/\(nom)"
            guard let date = (try? FileManager.default.attributesOfItem(atPath: chemin))?[.modificationDate] as? Date, lus[nom]?.0 != date,
                  let data = FileManager.default.contents(atPath: chemin), let mois = try? JSONDecoder().decode(Mois<Entree>.self, from: data) else { continue }
            lus[nom] = (date, mois.ops)
        }
        var tout: [String: Entree] = [:]
        for (_, ops) in lus.values { tout.merge(ops) { $1 } }
        // Une ligne est complétée pendant une heure : la plus récente compte.
        for m in recents where m.date >= (tout[m.id]?.date ?? 0) { tout[m.id] = m }
        return tout.values.sorted { $0.date > $1.date }
    }
}

let calendrier: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.locale = Locale(identifier: "fr_FR")
    c.firstWeekday = 2
    c.minimumDaysInFirstWeek = 4
    return c
}()

func dateFr(_ date: Date, _ format: String) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "fr_FR")
    f.calendar = calendrier
    f.dateFormat = format
    return f.string(from: date)
}

enum Pas: String, CaseIterable, Identifiable {
    case heure = "Heure", jour = "Jour", semaine = "Semaine", mois = "Mois", annee = "Année"
    var id: String { rawValue }
    var unite: Calendar.Component {
        switch self { case .heure: return .hour; case .jour: return .day; case .semaine: return .weekOfYear; case .mois: return .month; case .annee: return .year }
    }

    // Les dates de début de chaque barre, puis la fin de la dernière : les
    // heures d'un jour, les jours d'un mois, douze semaines, les mois d'un an.
    func bornes(_ recul: Int, maintenant: Date = Date()) -> [Date] {
        let (cadre, saut): (Calendar.Component, Int) = {
            switch self { case .heure: return (.day, 1); case .jour: return (.month, 1); case .semaine: return (.weekOfYear, 12); case .mois: return (.year, 1); case .annee: return (.year, 5) }
        }()
        let ici = calendrier.dateInterval(of: cadre, for: maintenant)!.start
        let debut = calendrier.date(byAdding: cadre, value: -recul * saut - (saut - 1), to: ici)!
        let fin = calendrier.date(byAdding: cadre, value: saut, to: debut)!
        var dates = [debut]
        while let d = dates.last, d < fin, let s = calendrier.date(byAdding: unite, value: 1, to: d) { dates.append(s) }
        return dates
    }

    func periode(_ b: [Date]) -> String {
        guard let a = b.first, let z = b.last?.addingTimeInterval(-1) else { return "" }
        switch self {
        case .heure: return calendrier.isDateInToday(a) ? "Aujourd'hui" : calendrier.isDateInYesterday(a) ? "Hier" : dateFr(a, "EEEE d MMMM")
        case .jour: return dateFr(a, "MMMM yyyy").capitalized
        case .semaine: return "\(dateFr(a, "d MMM")) au \(dateFr(z, "d MMM yyyy"))"
        case .mois: return dateFr(a, "yyyy")
        case .annee: return "\(dateFr(a, "yyyy")) à \(dateFr(z, "yyyy"))"
        }
    }

    func court(_ d: Date) -> String {
        switch self { case .heure: return dateFr(d, "H'h'"); case .jour: return dateFr(d, "d"); case .semaine: return dateFr(d, "d MMM"); case .mois: return dateFr(d, "MMM"); case .annee: return dateFr(d, "yyyy") }
    }

    func long(_ d: Date, _ fin: Date) -> String {
        switch self {
        case .heure: return "\(dateFr(d, "H'h'")) à \(dateFr(fin, "H'h'"))"
        case .jour: return dateFr(d, "EEEE d MMMM")
        case .semaine: return "Semaine du \(dateFr(d, "d MMMM"))"
        case .mois: return dateFr(d, "MMMM yyyy").capitalized
        case .annee: return "Année \(dateFr(d, "yyyy"))"
        }
    }

    // Une étiquette sur combien : elles ne doivent pas se toucher.
    var espace: Int { switch self { case .heure: return 3; case .jour: return 5; case .semaine: return 2; case .mois, .annee: return 1 } }
}

struct Tranche: Identifiable { var id: Int; var debut: Date; var fin: Date; var gagne = 0.0; var depense = 0.0 }
struct Poste: Identifiable { var id: String; var genre: Genre; var label: String; var icon: Int?; var total: Double; var fois: Int }

struct Bilan {
    var bornes: [Date] = []
    var tranches: [Tranche] = []
    var lignes: [Mouvement] = []

    init() {}
    init(_ tout: [Mouvement], pas: Pas, recul: Int, genres: Set<String>) {
        bornes = pas.bornes(recul)
        tranches = zip(bornes, bornes.dropFirst()).enumerated().map { Tranche(id: $0, debut: $1.0, fin: $1.1) }
        guard let a = bornes.first, let z = bornes.last else { return }
        lignes = tout.filter { $0.heure >= a && $0.heure < z && (genres.isEmpty || genres.contains(Genre.de($0.kind).id)) }
        for m in lignes {
            guard let i = tranches.lastIndex(where: { $0.debut <= m.heure }) else { continue }
            if m.amount > 0 { tranches[i].gagne += m.amount } else { tranches[i].depense -= m.amount }
        }
    }

    func postes(_ tranche: Int?) -> [Poste] {
        var par: [String: Poste] = [:]
        for m in dans(tranche) {
            let cle = "\(m.kind)|\(m.label)|\(m.amount > 0)"
            var p = par[cle] ?? Poste(id: cle, genre: Genre.de(m.kind), label: m.label, icon: m.icon, total: 0, fois: 0)
            p.total += m.amount
            p.fois += m.count
            par[cle] = p
        }
        return par.values.sorted { (abs($0.total), $0.id) > (abs($1.total), $1.id) }
    }

    func totaux(_ tranche: Int?) -> (Double, Double) {
        dans(tranche).reduce(into: (0.0, 0.0)) { if $1.amount > 0 { $0.0 += $1.amount } else { $0.1 -= $1.amount } }
    }

    private func dans(_ tranche: Int?) -> [Mouvement] {
        guard let tranche, tranches.indices.contains(tranche) else { return lignes }
        let t = tranches[tranche]
        return lignes.filter { $0.heure >= t.debut && $0.heure < t.fin }
    }
}

let bleuGain = Color(red: 0.224, green: 0.529, blue: 0.898)
let orangeDepense = Color(red: 0.851, green: 0.349, blue: 0.149)

func signe(_ n: Double) -> String { (n > 0 ? "+" : n < 0 ? "−" : "") + nombre(abs(n)) }

func compact(_ n: Double) -> String {
    let a = abs(n)
    let s = n < 0 ? "−" : ""
    func un(_ x: Double) -> String { x == x.rounded() ? nombre(x) : String(format: "%.1f", x).replacingOccurrences(of: ".", with: ",") }
    return a >= 1_000_000 ? "\(s)\(un(a / 1_000_000)) M" : a >= 10_000 ? "\(s)\(un(a / 1000)) k" : "\(s)\(nombre(a))"
}

struct Tuile: View {
    var titre: String
    var valeur: String
    var marque: Color?
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                if let marque { RoundedRectangle(cornerRadius: 2).fill(marque).frame(width: 9, height: 9) }
                Text(titre).font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
            }
            Text(valeur).font(.system(size: 22, weight: .bold, design: .rounded)).foregroundStyle(encre).lineLimit(1).minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 14))
        .accessibilityElement(children: .combine)
    }
}

struct Puce: View {
    var texte: String
    var symbole: String?
    var actif: Bool
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let symbole { Image(systemName: symbole).font(.system(size: 10, weight: .semibold)) }
                Text(texte).font(.system(size: 12, weight: .semibold))
            }
            .foregroundStyle(actif ? fond : encre.opacity(0.85))
            .padding(.horizontal, 11).padding(.vertical, 6)
            .background(actif ? AnyShapeStyle(or) : AnyShapeStyle(.white.opacity(0.07)), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(actif ? .isSelected : [])
    }
}

struct TitrePage: View {
    var titre: String
    var retour: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            Bouton(image: "chevron.left", aide: "Retour au tableau de bord (Échap)", action: retour)
            Text(titre).font(.system(size: 18, weight: .bold, design: .rounded)).foregroundStyle(encre)
        }
    }
}

struct GraphiqueKamas: View {
    var bilan: Bilan
    var pas: Pas
    @Binding var choisie: Int?
    @State private var survol: Int?

    private var plafond: Double { max(1, bilan.tranches.map(\.gagne).max() ?? 1) }
    private var plancher: Double { max(0, bilan.tranches.map(\.depense).max() ?? 0) }

    var body: some View {
        let n = bilan.tranches.count
        Chart {
            ForEach(bilan.tranches) { t in
                let force = (survol ?? choisie) == nil || (survol ?? choisie) == t.id ? 1.0 : 0.42
                if t.gagne > 0 {
                    BarMark(x: .value("Période", String(t.id)), yStart: .value("Kamas", 0), yEnd: .value("Kamas", t.gagne), width: .fixed(largeur(n)))
                        .clipShape(UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4))
                        .foregroundStyle(bleuGain.opacity(force))
                }
                if t.depense > 0 {
                    BarMark(x: .value("Période", String(t.id)), yStart: .value("Kamas", 0), yEnd: .value("Kamas", -t.depense), width: .fixed(largeur(n)))
                        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 4, bottomTrailingRadius: 4))
                        .foregroundStyle(orangeDepense.opacity(force))
                }
            }
            RuleMark(y: .value("Zéro", 0)).foregroundStyle(.white.opacity(0.3)).lineStyle(StrokeStyle(lineWidth: 1))
            if let i = survol ?? choisie, bilan.tranches.indices.contains(i) {
                let t = bilan.tranches[i]
                RuleMark(x: .value("Période", String(i))).foregroundStyle(.clear)
                    .annotation(position: .top, spacing: 0, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(pas.long(t.debut, t.fin)).font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
                            ligne(bleuGain, signe(t.gagne), "gagnés")
                            ligne(orangeDepense, signe(-t.depense), "dépensés")
                        }
                        .padding(9)
                        .background(Color(red: 0.17, green: 0.18, blue: 0.25), in: RoundedRectangle(cornerRadius: 10))
                        .allowsHitTesting(false)
                    }
            }
        }
        .chartXScale(domain: (0..<n).map(String.init))
        .chartYScale(domain: -plancher * 1.08...plafond * 1.08)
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
                // Toute la colonne réagit, pas seulement la barre.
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
        .accessibilityLabel("Kamas gagnés et dépensés, \(pas.periode(bilan.bornes))")
    }

    private func ligne(_ c: Color, _ valeur: String, _ nom: String) -> some View {
        HStack(spacing: 6) {
            Capsule().fill(c).frame(width: 10, height: 3)
            Text(valeur).font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(encre)
            Text(nom).font(.system(size: 11)).foregroundStyle(douce)
        }
        .fixedSize()
    }

    private func largeur(_ n: Int) -> CGFloat { n > 26 ? 13 : n > 14 ? 17 : 24 }

    private func colonne(_ p: CGPoint, _ proxy: ChartProxy, _ g: GeometryProxy) -> Int? {
        guard let cadre = proxy.plotFrame.map({ g[$0] }), cadre.contains(p),
              let x: String = proxy.value(atX: p.x - cadre.minX), let i = Int(x) else { return nil }
        return bilan.tranches.indices.contains(i) ? i : nil
    }
}

struct PageKamas: View {
    @ObservedObject var modele: Modele
    @State private var pas: Pas = Pas(rawValue: ProcessInfo.processInfo.environment["SUIVI_PAS"] ?? "") ?? .heure
    @State private var recul = 0
    @State private var genres: Set<String> = []
    @State private var choisie: Int?
    @State private var bilan = Bilan()

    var body: some View {
        let (gagne, depense) = bilan.totaux(choisie)
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                TitrePage(titre: "Suivi des kamas") { modele.page = .tableau }
                Spacer()
                if let premier = modele.mouvements.last { Text("Suivi depuis le \(dateFr(Date(timeIntervalSince1970: premier.hour / 1000), "d MMMM yyyy"))").font(.system(size: 11)).foregroundStyle(douce) }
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
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            FiltresAdaptatifs {
                Puce(texte: "Tout", symbole: nil, actif: genres.isEmpty) { genres = [] }
                ForEach(Genre.tous) { g in
                    Puce(texte: g.nom, symbole: g.symbole, actif: genres.contains(g.id)) {
                        if genres.contains(g.id) { genres.remove(g.id) } else { genres.insert(g.id) }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 12) {
                Tuile(titre: "Gagné", valeur: signe(gagne), marque: bleuGain)
                Tuile(titre: "Dépensé", valeur: signe(-depense), marque: orangeDepense)
                Tuile(titre: "Bilan", valeur: signe(gagne - depense), marque: nil)
            }
            HStack(spacing: 12) {
                Carte(titre: "Par \(pas.rawValue.lowercased())", note: "Clique sur une colonne pour voir son détail") {
                    HStack(spacing: 14) { legende(bleuGain, "Gagné"); legende(orangeDepense, "Dépensé") }
                    if bilan.lignes.isEmpty { vide } else { GraphiqueKamas(bilan: bilan, pas: pas, choisie: $choisie) }
                }
                Carte(titre: titreDetail, note: nil) {
                    let postes = bilan.postes(choisie)
                    if postes.isEmpty { Text("Rien ici.").font(.system(size: 12)).foregroundStyle(douce) }
                    ScrollView {
                        LazyVStack(spacing: 9) { ForEach(postes) { LignePoste(poste: $0) } }
                    }
                    .scrollIndicators(.automatic)
                }
                .overlay(alignment: .topTrailing) {
                    if choisie != nil { Button("Tout afficher") { choisie = nil }.buttonStyle(.plain).font(.system(size: 11, weight: .medium)).foregroundStyle(douce).padding(14) }
                }
                .frame(minWidth: 240, idealWidth: 370, maxWidth: 370)
            }
        }
        .onAppear(perform: calculer)
        .onChange(of: modele.mouvements) { calculer() }
        .onChange(of: pas) { choisie = nil; calculer() }
        .onChange(of: recul) { choisie = nil; calculer() }
        .onChange(of: genres) { calculer() }
        // La période en cours avance aussi quand rien ne bouge.
        .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { _ in calculer() }
    }

    private var titreDetail: String {
        guard let i = choisie, bilan.tranches.indices.contains(i) else { return "Détail de la période" }
        return pas.long(bilan.tranches[i].debut, bilan.tranches[i].fin)
    }

    private var vide: some View {
        VStack(spacing: 8) {
            Image(systemName: "chart.bar.xaxis").font(.system(size: 30)).foregroundStyle(.white.opacity(0.22))
            Text(modele.mouvements.isEmpty ? "Le suivi commencera dès que le bot gagnera ou dépensera des kamas." : "Aucun mouvement ici. Change de période ou de filtre.")
                .font(.system(size: 12)).foregroundStyle(douce)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func legende(_ c: Color, _ nom: String) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 2).fill(c).frame(width: 10, height: 10)
            Text(nom).font(.system(size: 11)).foregroundStyle(douce)
        }
    }

    private func calculer() {
        bilan = Bilan(modele.mouvements, pas: pas, recul: recul, genres: genres)
    }
}

struct LignePoste: View {
    var poste: Poste
    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(.white.opacity(0.07))
                if let image = Images.objet(poste.icon) { Image(nsImage: image).resizable().interpolation(.high).scaledToFit().padding(3) }
                else { Image(systemName: poste.genre.symbole).font(.system(size: 13, weight: .semibold)).foregroundStyle(or) }
            }
            .frame(width: 32, height: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(poste.label).font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1)
                Text(poste.fois > 1 ? "\(poste.genre.nom), × \(nombre(Double(poste.fois)))" : poste.genre.nom).font(.system(size: 10)).foregroundStyle(douce)
            }
            Spacer(minLength: 6)
            Text(signe(poste.total)).font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(encre).fixedSize()
            Image(systemName: poste.total > 0 ? "arrow.up.right" : "arrow.down.right").font(.system(size: 9, weight: .bold))
                .foregroundStyle(poste.total > 0 ? bleuGain : orangeDepense).accessibilityHidden(true)
        }
        .help(poste.label)
        .accessibilityElement(children: .combine)
    }
}
