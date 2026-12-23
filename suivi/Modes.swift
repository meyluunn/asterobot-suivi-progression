// Le mode du bot : progression (par défaut), farm kamas, up métier, farm
// métier. Le script lit les réglages « mode » et « metierMode » ; l'ancien
// « modeKamas » est remis à faux pour ne garder qu'un seul choix.
import AppKit
import SwiftUI

struct ModeBot: Identifiable, Hashable {
    var id: String
    var nom: String
    var symbole: String
    var couleur: Color
    var aide: String
    var avecMetier: Bool

    static let tous: [ModeBot] = [
        ModeBot(id: "progression", nom: "Progression", symbole: "arrow.up.right.circle.fill", couleur: Color(red: 0.36, green: 0.84, blue: 0.5),
                aide: "Le stuff, les zones et les donjons, palier après palier. Le mode par défaut.", avecMetier: false),
        ModeBot(id: "kamas", nom: "Farm kamas", symbole: "circle.circle.fill", couleur: or,
                aide: "Récoltes, drops et fabrications qui rapportent le plus, puis la vente. Il dit pourquoi il va farmer à chaque endroit.", avecMetier: false),
        ModeBot(id: "upMetier", nom: "Up métier", symbole: "hammer.fill", couleur: .orange,
                aide: "Monte le métier choisi. Récolte : la zone qui donne le plus d'XP par heure, en récoltant le reste sur le chemin. Fabrication : les recettes qui donnent le plus d'XP pour l'effort, avec leurs ingrédients.", avecMetier: true),
        ModeBot(id: "farmMetier", nom: "Farm métier", symbole: "leaf.fill", couleur: .teal,
                aide: "Récolte avec le métier choisi ce qui rapporte le plus : prix moyen et quantité trouvée, mesurés en kamas par heure au fil des tours.", avecMetier: true),
        ModeBot(id: "astuces", nom: "Astuces kamas", symbole: "lightbulb.fill", couleur: Color(red: 0.95, green: 0.55, blue: 0.85),
                aide: "Les astuces choisies, chacune sa boucle, à tour de rôle : farmer, fabriquer 100 objets, les mettre en vente.", avecMetier: false),
    ]

    static func de(_ id: String) -> ModeBot { tous.first { $0.id == id } ?? tous[0] }
}

// Les métiers de récolte : les seuls du mode « Farm métier ».
let metiersRecolte = [28, 26, 36, 24, 2]

struct BrouillonMode: Equatable {
    var mode: String
    var metier: Int
    var astuces: [Int]
    var ressources: [Int]
    var stocker: Bool
}

extension Modele {
    var mode: String {
        if case .texte(let t) = reglages.first(where: { $0.id == "mode" })?.valeur, ModeBot.tous.contains(where: { $0.id == t }), t != "progression" { return t }
        return farmKamas ? "kamas" : "progression"
    }

    var metierMode: Int {
        if case .nombre(let n) = reglages.first(where: { $0.id == "metierMode" })?.valeur { return n }
        return 0
    }

    var modesDisponibles: Bool { reglages.contains { $0.id == "mode" } }

    func choixMode(_ mode: String) -> BrouillonMode {
        let metier = metiersPour(mode).contains(metierMode) ? metierMode : 0
        return BrouillonMode(mode: mode, metier: metier, astuces: astucesChoisies.sorted(),
                         ressources: metier == 0 ? [] : ressourcesMetier, stocker: stockeMetier)
    }

    func choisirMode(_ choix: BrouillonMode) {
        guard modesDisponibles else { return }
        var valeurs: [String: Valeur] = ["mode": .texte(choix.mode)]
        if ModeBot.de(choix.mode).avecMetier {
            guard metiersPour(choix.mode).contains(choix.metier) else { return }
            valeurs["metierMode"] = .nombre(choix.metier)
            if choix.metier != metierMode || choix.mode == "farmMetier" {
                valeurs["ressourcesMetier"] = .liste(choix.ressources)
            }
        }
        if choix.mode == "farmMetier" { valeurs["butinMetier"] = .texte(choix.stocker ? "banque" : "vendre") }
        if choix.mode == "astuces" { valeurs["astuces"] = .liste(choix.astuces) }
        if farmKamas { valeurs["modeKamas"] = .oui(false) }
        changer(valeurs, nom: "Mode du bot")
    }

    // Les métiers proposés : ceux de récolte pour « Farm métier », sinon tous
    // ceux que le personnage a appris.
    func metiersPour(_ mode: String) -> [Int] {
        let appris = metiers.filter { $0.level > 0 }.map(\.jobId)
        let liste = mode == "farmMetier" ? metiersRecolte : (appris.isEmpty ? Array(nomsMetiers.keys) : appris)
        return liste.filter { nomsMetiers[$0] != nil }.sorted { (niveau($0), $0) > (niveau($1), $1) }
    }

    func niveau(_ job: Int) -> Int { metiers.first { $0.jobId == job }?.level ?? 0 }

    var ressourcesMetier: [Int] {
        if case .liste(let l) = reglages.first(where: { $0.id == "ressourcesMetier" })?.valeur { return l }
        return []
    }

    var stockeMetier: Bool {
        if case .texte(let t) = reglages.first(where: { $0.id == "butinMetier" })?.valeur { return t == "banque" }
        return false
    }
}

// Les astuces kamas du script : (numéro, nom, ce qu'elle fait, disponible).
struct Astuce: Identifiable, Hashable { var id: Int; var nom: String; var aide: String; var prete: Bool }
let astucesKamas: [Astuce] = [
    Astuce(id: 1, nom: "Filet de capture universel", aide: "Récolte Frêne et Fer, fabrique 100 filets à l'atelier des éleveurs, puis les met en vente.", prete: true),
    Astuce(id: 2, nom: "Extrait de mangeoire", aide: "Selon Éleveur et Pêcheur : filets, puis minuscules, petits, normaux ou gigantesques extraits d'expérience de monture, 100 à chaque boucle, mis en vente.", prete: true),
    Astuce(id: 3, nom: "Brisage volkorne", aide: "Capture de volkornes, enclos, puis brisage. Pas encore disponible : il faut d'abord enregistrer une capture et l'enclos.", prete: false),
]

extension Modele {
    var astucesChoisies: [Int] {
        if case .liste(let l) = reglages.first(where: { $0.id == "astuces" })?.valeur { return l }
        return []
    }

}

struct RessourceMetier: Hashable { var id: Int; var nom: String; var niveau: Int; var icone: Int }

// Pour « Farm métier » : les ressources visées (4 au plus, aucune pour la plus
// rentable) et ce que devient le butin.
struct OptionsFarmMetier: View {
    @ObservedObject var modele: Modele
    var job: Int
    @Binding var choisies: [Int]
    @Binding var stocker: Bool
    @State private var liste: [RessourceMetier] = []
    var body: some View {
        let niveau = modele.niveau(job)
        VStack(alignment: .leading, spacing: 8) {
            FiltresAdaptatifs(espace: 8) {
                Text("Ressources").font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
                Text(choisies.isEmpty ? "la plus rentable, mesurée en kamas par heure" : "\(choisies.count) sur 4 au plus").font(.system(size: 11)).foregroundStyle(douce)
                Text("Butin").font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
                bouton("Le vendre", "tag.fill", actif: !stocker) { stocker = false }
                bouton("Le stocker en banque", "building.columns.fill", actif: stocker) { stocker = true }
            }
            FiltresAdaptatifs {
                bouton("Le plus rentable", "sparkles", actif: choisies.isEmpty) { choisies = [] }
                ForEach(liste.filter { $0.niveau <= max(niveau, 1) }, id: \.id) { r in
                    let ici = choisies.contains(r.id)
                    HStack(spacing: 5) {
                        if let image = Images.objet(r.icone) { Image(nsImage: image).resizable().scaledToFit().frame(width: 18, height: 18) }
                        Text(r.nom).font(.system(size: 12, weight: .semibold))
                        Text("\(r.niveau)").font(.system(size: 10, weight: .bold)).opacity(0.6)
                    }
                    .foregroundStyle(ici ? fond : encre)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(ici ? AnyShapeStyle(Color.teal) : AnyShapeStyle(.white.opacity(0.07)), in: Capsule())
                    .contentShape(Capsule())
                    .onTapGesture {
                        if ici { choisies.removeAll { $0 == r.id } }
                        else if choisies.count < 4 { choisies.append(r.id) }
                    }
                    .opacity(!ici && choisies.count >= 4 ? 0.4 : 1)
                    .help(ici ? "Ne plus viser \(r.nom)" : choisies.count >= 4 ? "4 ressources au plus" : "Viser \(r.nom) (niveau \(r.niveau))")
                }
            }
            Text("Le bot ne vend ni ne stocke avant d'avoir les sacs pleins (\(modele.reglages.first { $0.id == "sacsMax" }.flatMap { if case .nombre(let n) = $0.valeur { return n } else { return nil } } ?? 96) %).")
                .font(.system(size: 11)).foregroundStyle(douce)
        }
        .task(id: job) {
            liste = []
            let lues = await modele.ressources(job)
            if !Task.isCancelled { liste = lues.map { RessourceMetier(id: $0.0, nom: $0.1, niveau: $0.2, icone: $0.3) } }
        }
    }

    private func bouton(_ titre: String, _ image: String, actif: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(titre, systemImage: image).font(.system(size: 11, weight: .semibold)).foregroundStyle(actif ? fond : douce)
                .padding(.horizontal, 9).padding(.vertical, 4).background(actif ? AnyShapeStyle(Color.teal) : AnyShapeStyle(.white.opacity(0.07)), in: Capsule())
                .fixedSize()
        }
        .buttonStyle(.plain)
    }
}

// Le choix reste ouvert pendant l’actualisation de l’activité du bot.
struct PastilleMode: View {
    @ObservedObject var modele: Modele
    @State private var selection = false

    var body: some View {
        let mode = ModeBot.de(modele.mode)
        let metier = mode.avecMetier ? nomsMetiers[modele.metierMode] : nil
        Button { selection = true } label: {
            HStack(spacing: 5) {
                Image(systemName: mode.symbole)
                ViewThatFits(in: .horizontal) {
                    if let metier {
                        Text("\(mode.nom) · \(metier)").fixedSize()
                    }
                    Text(mode.nom).lineLimit(1)
                }
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 10, weight: .semibold))
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(mode.couleur)
            .padding(.horizontal, 8)
            .frame(height: 24)
            .background(mode.couleur.opacity(0.13), in: Capsule())
            .overlay { Capsule().strokeBorder(mode.couleur.opacity(0.34)) }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!modele.modesDisponibles)
        .help(modele.modesDisponibles ? "Changer de mode du bot" : "Ouvre Asterobot pour changer de mode")
        .accessibilityLabel("Changer de mode du bot")
        .accessibilityValue([mode.nom, metier].compactMap { $0 }.joined(separator: ", "))
        .sheet(isPresented: $selection) { SelecteurModes(modele: modele) }
    }
}

struct SelecteurModes: View {
    @ObservedObject var modele: Modele
    @Environment(\.dismiss) private var fermer

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label("Modes du bot", systemImage: "slider.horizontal.3")
                    .font(.system(size: 17, weight: .semibold)).foregroundStyle(encre)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Fermer") { fermer() }.keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
            Divider()
            CarteMode(modele: modele)
                .padding(18)
        }
        .frame(width: 580)
        .fixedSize(horizontal: false, vertical: true)
        .background(fond)
        .environment(\.colorScheme, .dark)
    }
}

// Les réglages et le sélecteur utilisent les mêmes choix de mode et de métier.
struct CarteMode: View {
    @ObservedObject var modele: Modele
    @State private var brouillon: BrouillonMode?

    private var choix: BrouillonMode { brouillon ?? modele.choixMode(modele.mode) }

    private func modifier(_ modification: (inout BrouillonMode) -> Void) {
        var prochain = choix
        modification(&prochain)
        brouillon = prochain
    }

    private func basculerAstuce(_ id: Int) {
        modifier {
            let toutes = astucesKamas.filter(\.prete).map(\.id)
            var selection = Set($0.astuces.isEmpty ? toutes : $0.astuces)
            if selection.remove(id) == nil { selection.insert(id) }
            $0.astuces = selection == Set(toutes) ? [] : selection.sorted()
        }
    }

    var body: some View {
        let actuel = ModeBot.de(modele.mode)
        let proposition = choix
        let affiche = ModeBot.de(proposition.mode)
        let valide = !affiche.avecMetier || modele.metiersPour(affiche.id).contains(proposition.metier)
        VStack(alignment: .leading, spacing: 12) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 128), spacing: 8)], spacing: 8) {
                ForEach(ModeBot.tous) { m in
                    tuile(m, actif: m.id == actuel.id, ouverte: m.id == affiche.id)
                }
            }
            Text(affiche.aide).font(.system(size: 12)).foregroundStyle(douce)
                .fixedSize(horizontal: false, vertical: true)
            if affiche.id == "astuces" {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Text("Astuces choisies").font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
                        Text(proposition.astuces.isEmpty ? "toutes, à tour de rôle" : "\(proposition.astuces.count) à tour de rôle").font(.system(size: 11)).foregroundStyle(douce)
                        Spacer()
                        if !proposition.astuces.isEmpty {
                            Button("Toutes") { modifier { $0.astuces = [] } }.controlSize(.small)
                        }
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 8, alignment: .topLeading)], spacing: 8) {
                        ForEach(astucesKamas) { a in
                            let coche = a.prete && (proposition.astuces.isEmpty || proposition.astuces.contains(a.id))
                            Button { basculerAstuce(a.id) } label: {
                                HStack(alignment: .top, spacing: 8) {
                                    Image(systemName: coche ? "checkmark.square.fill" : "square").font(.system(size: 15, weight: .semibold))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("\(String(format: "%02d", a.id)) · \(a.nom)").font(.system(size: 12, weight: .bold))
                                        Text(a.aide).font(.system(size: 10)).opacity(0.75).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                                    }
                                    Spacer(minLength: 0)
                                }
                                .foregroundStyle(coche ? fond : encre)
                                .padding(9).frame(maxWidth: .infinity, alignment: .topLeading)
                                .background(coche ? AnyShapeStyle(affiche.couleur) : AnyShapeStyle(.white.opacity(0.06)), in: RoundedRectangle(cornerRadius: 12))
                                .contentShape(RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain).disabled(!a.prete).opacity(a.prete ? 1 : 0.45).help(a.aide)
                        }
                    }
                }
            }
            if affiche.avecMetier {
                VStack(alignment: .leading, spacing: 8) {
                    Text(affiche.id == "farmMetier" ? "Métier de récolte à farmer" : "Métier à monter")
                        .font(.system(size: 13, weight: .semibold)).foregroundStyle(encre)
                    FiltresAdaptatifs {
                        ForEach(modele.metiersPour(affiche.id), id: \.self) { j in puce(j, mode: affiche) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if affiche.id == "farmMetier", valide {
                        Divider().overlay(.white.opacity(0.1))
                        OptionsFarmMetier(modele: modele, job: proposition.metier,
                            choisies: Binding(get: { choix.ressources }, set: { ressources in modifier { $0.ressources = ressources } }),
                            stocker: Binding(get: { choix.stocker }, set: { stocker in modifier { $0.stocker = stocker } }))
                    }
                }
            }
            HStack {
                if !valide {
                    Text("Choisis un métier pour continuer.").font(.system(size: 11)).foregroundStyle(douce)
                }
                Spacer()
                Button(affiche.id == actuel.id ? "Enregistrer les choix" : "Sélectionner ce mode") {
                    modele.choisirMode(proposition)
                    brouillon = nil
                }
                .buttonStyle(.borderedProminent)
                .tint(affiche.couleur)
                .disabled(!valide || proposition == modele.choixMode(actuel.id))
            }
        }
        .padding(14)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 18))
        .disabled(!modele.modesDisponibles)
        .opacity(modele.modesDisponibles ? 1 : 0.5)
        .onChange(of: modele.botActuel) { _, _ in brouillon = nil }
    }

    private func tuile(_ m: ModeBot, actif: Bool, ouverte: Bool) -> some View {
        Button {
            if m.id != choix.mode { brouillon = modele.choixMode(m.id) }
        } label: {
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Image(systemName: m.symbole).font(.system(size: 15, weight: .semibold))
                    Spacer()
                    if actif {
                        Label("Actif", systemImage: "checkmark.circle.fill")
                            .font(.system(size: 10, weight: .semibold))
                    }
                }
                .foregroundStyle(m.couleur)
                Text(m.nom).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre)
            }
            .padding(10)
            .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
            .background(ouverte ? m.couleur.opacity(0.16) : .white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
            .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(ouverte ? m.couleur.opacity(0.67) : .white.opacity(0.08)) }
            .contentShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .help(m.aide)
        .accessibilityLabel("Mode \(m.nom)")
        .accessibilityValue(actif ? "Actif" : ouverte ? "Aperçu" : "")
        .accessibilityAddTraits(ouverte ? .isSelected : [])
    }

    private func puce(_ job: Int, mode: ModeBot) -> some View {
        let choisi = choix.metier == job
        return Button {
            modifier {
                if job != $0.metier {
                    $0.metier = job
                    $0.ressources = job == modele.metierMode ? modele.ressourcesMetier : []
                }
            }
        } label: {
            HStack(spacing: 6) {
                if let image = Images.metier(job) { Image(nsImage: image).resizable().scaledToFit().frame(width: 20, height: 20) }
                Text(nomsMetiers[job] ?? "Métier \(job)").font(.system(size: 12, weight: .semibold))
                Text("\(modele.niveau(job))").font(.system(size: 11, weight: .bold, design: .rounded)).monospacedDigit().opacity(0.7)
            }
            .foregroundStyle(choisi ? fond : encre)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(choisi ? AnyShapeStyle(mode.couleur) : AnyShapeStyle(.white.opacity(0.07)), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(choisi ? .isSelected : [])
        .help("\(nomsMetiers[job] ?? "Métier \(job)"), niveau \(modele.niveau(job))")
    }
}
