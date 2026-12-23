// Les réglages du script, modifiables ici. Chaque changement envoie seulement
// le réglage concerné : le bot l'applique aussitôt, les autres ne bougent pas.
import SwiftUI

enum Valeur: Equatable {
    case oui(Bool), nombre(Int), texte(String), liste([Int]), autre

    init(_ brut: Any?, type: String) {
        switch type {
        case "bool": self = (brut as? Bool).map { .oui($0) } ?? .autre
        case "int": self = (brut as? NSNumber).map { .nombre($0.intValue) } ?? .autre
        case "string": self = (brut as? String).map { .texte($0) } ?? .autre
        case "array": self = (brut as? [NSNumber]).map { .liste($0.map(\.intValue)) } ?? ((brut as? [Any])?.isEmpty == true ? .liste([]) : .autre)
        default: self = .autre
        }
    }

    var json: Any? {
        switch self { case .oui(let v): return v; case .nombre(let v): return v; case .texte(let v): return v; case .liste(let v): return v; case .autre: return nil }
    }
}

struct Reglage: Identifiable, Equatable {
    var id: String; var nom: String; var aide: String; var type: String
    var valeur: Valeur; var defaut: Valeur
    var min: Int?; var max: Int?; var unite: String?; var table: String?
    var choix: [Choix] = []
    struct Choix: Equatable, Hashable { var valeur: String; var nom: String }

    init?(_ d: [String: Any]) {
        guard let id = d["name"] as? String, let type = d["type"] as? String else { return nil }
        self.id = id
        self.type = type
        nom = d["label"] as? String ?? id
        aide = d["description"] as? String ?? ""
        defaut = Valeur(d["default"], type: type)
        valeur = d["value"] == nil ? defaut : Valeur(d["value"], type: type)
        min = (d["min"] as? NSNumber)?.intValue
        max = (d["max"] as? NSNumber)?.intValue
        unite = d["unit"] as? String
        table = d["ref"] as? String
        choix = (d["choices"] as? [[String: Any]] ?? []).compactMap { c in
            (c["value"] as? String).map { Choix(valeur: $0, nom: c["label"] as? String ?? $0) }
        }
    }

    // Les réglages du script dans la réponse d'Asterobot.
    static func lire(_ data: Data) -> [Reglage]? {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let paquet = (json["packages"] as? [[String: Any]])?.first(where: { $0["name"] as? String == "progression" }) else { return nil }
        return (paquet["parameters"] as? [[String: Any]])?.compactMap { Reglage($0) }
    }

    // Les tables et les listes que l'app ne sait pas modifier sans risque.
    var simple: Bool {
        switch valeur { case .autre: return false; case .liste: return table != nil; default: return !Self.internes.contains(id) }
    }
    static let internes: Set<String> = ["sauvegarde"]
    // Lus seulement quand le script démarre.
    static let auLancement: Set<String> = ["limitesAuto", "defis", "fenetre", "sauvegardeAuto"]
}

struct Rubrique: Identifiable, Hashable {
    var id: String { nom }
    var nom: String; var symbole: String; var reglages: [String]
    static let toutes = [
        Rubrique(nom: "Kamas", symbole: "circle.circle.fill", reglages: ["gererKamas", "kamasFin", "reserveKamas", "kamasMin", "acheter", "acheterPieces", "prixMaxEcart", "prixRessourceMaxPct", "prixMaxMonture", "prixMin", "prixPlancher"]),
        Rubrique(nom: "Combats", symbole: "bolt.fill", reglages: ["limitesAuto", "maxMonstres", "niveauGroupe", "margeMonstre", "vieMin", "fermerCombats", "defis", "bonusDefi", "defisVie", "armeChasse", "chasse"]),
        Rubrique(nom: "Éléments", symbole: "flame.fill", reglages: ["elementPrincipal", "caracteristique", "aussiEau", "aussiAir", "aussiTerre", "aussiFeu"]),
        Rubrique(nom: "Équipement", symbole: "shield.fill", reglages: ["equipement", "fabriquer", "recolter", "ouvrirSacs", "refarm", "refarmMax"]),
        Rubrique(nom: "Zones", symbole: "map.fill", reglages: ["monstresParZone", "zaaps", "portail", "succes", "ilesDebloquees", "zonesDebloquees", "zonesExclues"]),
        Rubrique(nom: "Donjons", symbole: "door.left.hand.closed", reglages: ["donjons", "trousseau", "donjonFois", "margeDonjon", "niveauxRetenter", "donjonsExclus"]),
        Rubrique(nom: "Banque", symbole: "building.columns.fill", reglages: ["sacsMax", "garder"]),
    ]
    static let reste = Rubrique(nom: "Divers", symbole: "ellipsis", reglages: [])

    // Un nouveau réglage du script apparaît dans « Divers » sans changer l'app.
    func choisir(_ tous: [Reglage]) -> [Reglage] {
        if self == Self.reste {
            let connus = Set(Self.toutes.flatMap(\.reglages)).union(["modeKamas", "mode", "metierMode", "ressourcesMetier", "butinMetier", "astuces"])
            return tous.filter { $0.simple && !connus.contains($0.id) }
        }
        return reglages.compactMap { id in tous.first { $0.id == id && $0.simple } }
    }
}

struct Interrupteur: View {
    var actif: Bool
    var couleur: Color = or
    var grand = false
    var action: () -> Void
    var body: some View {
        let h: CGFloat = grand ? 40 : 22
        let l: CGFloat = grand ? 74 : 38
        Button(action: action) {
            ZStack(alignment: actif ? .trailing : .leading) {
                Capsule().fill(actif ? AnyShapeStyle(couleur) : AnyShapeStyle(.white.opacity(0.16)))
                Circle().fill(.white).shadow(color: .black.opacity(0.25), radius: 2, y: 1).padding(grand ? 4 : 2.5)
            }
            .frame(width: l, height: h)
            .contentShape(Capsule())
            .animation(.spring(response: 0.25, dampingFraction: 0.85), value: actif)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(actif ? "Activé" : "Désactivé")
    }
}

struct CarteFarmKamas: View {
    @ObservedObject var modele: Modele
    var body: some View {
        let actif = modele.farmKamas
        HStack(spacing: 18) {
            ZStack {
                Circle().fill(actif ? AnyShapeStyle(.black.opacity(0.16)) : AnyShapeStyle(or.opacity(0.18)))
                Image(systemName: "circle.circle.fill").font(.system(size: 32, weight: .bold)).foregroundStyle(actif ? fond : or)
            }
            .frame(width: 64, height: 64).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 10) {
                    Text("Mode farm kamas").font(.system(size: 21, weight: .bold, design: .rounded))
                    Text(actif ? "Activé" : "Désactivé").font(.system(size: 11, weight: .bold))
                        .padding(.horizontal, 9).padding(.vertical, 3)
                        .background(actif ? .black.opacity(0.16) : .white.opacity(0.09), in: Capsule())
                }
                Text(actif ? "Le bot fait ce qui rapporte le plus. Quand tout est en vente ou que rien n'est rentable, il continue sa progression en attendant."
                    : "Active-le à tout moment : le bot laisse sa zone ou sa recherche et passe aux kamas. Il la reprendra ensuite. Un donjon commencé est d'abord terminé.")
                    .font(.system(size: 12)).opacity(0.8).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Interrupteur(actif: actif, couleur: fond, grand: true) { modele.changer("modeKamas", .oui(!actif)) }
                .accessibilityLabel("Mode farm kamas")
                .disabled(!modele.reglages.contains { $0.id == "modeKamas" })
        }
        .foregroundStyle(actif ? fond : encre)
        .padding(18)
        .background {
            RoundedRectangle(cornerRadius: 18).fill(actif
                ? AnyShapeStyle(LinearGradient(colors: [Color(red: 1, green: 0.85, blue: 0.45), Color(red: 0.98, green: 0.68, blue: 0.25)], startPoint: .topLeading, endPoint: .bottomTrailing))
                : AnyShapeStyle(LinearGradient(colors: [or.opacity(0.2), .white.opacity(0.05)], startPoint: .leading, endPoint: .trailing)))
        }
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(or.opacity(actif ? 0 : 0.45), lineWidth: 1))
        .animation(.easeInOut(duration: 0.25), value: actif)
    }
}

struct PageReglages: View {
    @ObservedObject var modele: Modele
    @State private var rubrique = Rubrique.toutes.first { $0.nom == ProcessInfo.processInfo.environment["SUIVI_RUBRIQUE"] } ?? Rubrique.toutes[0]

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                TitrePage(titre: "Réglages") { modele.page = .tableau }
                Spacer()
                etatEnvoi
            }
            ScrollView {
                VStack(spacing: 12) {
                    CarteMode(modele: modele)
                    if modele.reglages.isEmpty {
                        Carte(titre: "Réglages indisponibles") {
                            Text("Asterobot doit être ouvert, avec le paquet « progression » choisi pour ce bot.").font(.system(size: 12)).foregroundStyle(douce)
                        }
                    } else {
                        HStack(alignment: .top, spacing: 12) {
                            menu
                            ColonnesReglages(reglages: rubrique.choisir(modele.reglages), modele: modele)
                        }
                    }
                }
            }
        }
    }

    private var menu: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Rubrique.toutes + (Rubrique.reste.choisir(modele.reglages).isEmpty ? [] : [Rubrique.reste])) { r in
                let ici = r == rubrique
                Button { rubrique = r } label: {
                    HStack(spacing: 10) {
                        Image(systemName: r.symbole).font(.system(size: 13, weight: .semibold)).frame(width: 20).foregroundStyle(ici ? or : douce)
                        Text(r.nom).font(.system(size: 13, weight: ici ? .semibold : .medium)).foregroundStyle(ici ? encre : encre.opacity(0.75))
                        Spacer()
                    }
                    .padding(.horizontal, 10).padding(.vertical, 9)
                    .background(.white.opacity(ici ? 0.11 : 0), in: RoundedRectangle(cornerRadius: 10))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(ici ? .isSelected : [])
            }
            Text("Les compteurs de zones et de donjons et les banques se changent dans Asteroboard.")
                .font(.system(size: 10)).foregroundStyle(douce).fixedSize(horizontal: false, vertical: true).padding(8)
        }
        .padding(8)
        .frame(width: 190)
        .frame(maxHeight: .infinity)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 16))
    }

    @ViewBuilder private var etatEnvoi: some View {
        if let erreur = modele.erreurReglage {
            Label(erreur, systemImage: "exclamationmark.triangle.fill").font(.system(size: 12, weight: .medium)).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.5)).lineLimit(1)
        } else if modele.envois > 0 {
            Label("Enregistrement…", systemImage: "arrow.triangle.2.circlepath").font(.system(size: 12)).foregroundStyle(douce)
        } else if modele.enregistre {
            Label("Enregistré", systemImage: "checkmark.circle.fill").font(.system(size: 12, weight: .medium)).foregroundStyle(Color(red: 0.45, green: 0.85, blue: 0.55))
        }
    }
}

struct LigneReglage: View {
    @ObservedObject var modele: Modele
    var reglage: Reglage

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(reglage.nom).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre).fixedSize(horizontal: false, vertical: true)
                    if !reglage.aide.isEmpty { Text(reglage.aide).font(.system(size: 11)).foregroundStyle(douce).lineLimit(2).help(reglage.aide) }
                }
                Spacer(minLength: 4)
                commande
            }
            if case .liste(let ids) = reglage.valeur, reglage.id == "ilesDebloquees" {
                ChoixIles(ids: ids) { modele.changer(reglage.id, .liste($0)) }
            } else if case .liste(let ids) = reglage.valeur, let table = reglage.table {
                ChoixNoms(modele: modele, table: table, ids: ids, plusieurs: true) { modele.changer(reglage.id, .liste($0)) }
            } else if case .nombre(let n) = reglage.valeur, let table = reglage.table {
                ChoixNoms(modele: modele, table: table, ids: n > 0 ? [n] : [], plusieurs: false) { modele.changer(reglage.id, .nombre($0.last ?? 0)) }
            }
            if Reglage.auLancement.contains(reglage.id) || change {
                HStack(spacing: 10) {
                    if Reglage.auLancement.contains(reglage.id) {
                        Label("Au prochain lancement du bot", systemImage: "clock").font(.system(size: 10, weight: .medium)).foregroundStyle(douce)
                    }
                    Spacer(minLength: 0)
                    if change {
                        Button { modele.changer(reglage.id, reglage.defaut) } label: {
                            Label("Par défaut : \(texteDefaut)", systemImage: "arrow.uturn.backward").font(.system(size: 10, weight: .medium)).foregroundStyle(or).lineLimit(1)
                        }
                        .buttonStyle(.plain).help("Remettre la valeur par défaut")
                    }
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 14))
    }

    private var change: Bool { reglage.valeur != reglage.defaut && reglage.defaut != .autre && reglage.table == nil }

    private var texteDefaut: String {
        switch reglage.defaut {
        case .oui(let v): return v ? "activé" : "désactivé"
        case .nombre(let n): return nombre(Double(n))
        case .texte(let t): return reglage.choix.first { $0.valeur == t }?.nom ?? t
        default: return ""
        }
    }

    @ViewBuilder private var commande: some View {
        switch reglage.valeur {
        case .oui(let v):
            Interrupteur(actif: v) { modele.changer(reglage.id, .oui(!v)) }.accessibilityLabel(reglage.nom)
        case .nombre(let n) where reglage.table == nil:
            ChampNombre(reglage: reglage, valeur: n) { modele.changer(reglage.id, .nombre($0)) }
        case .texte(let t) where !reglage.choix.isEmpty:
            Menu {
                ForEach(reglage.choix, id: \.self) { c in Button(c.nom) { modele.changer(reglage.id, .texte(c.valeur)) } }
            } label: {
                Text(reglage.choix.first { $0.valeur == t }?.nom ?? t).font(.system(size: 12, weight: .semibold))
            }
            .menuStyle(.button).fixedSize().accessibilityLabel(reglage.nom)
        case .texte(let t):
            ChampTexte(nom: reglage.nom, valeur: t) { modele.changer(reglage.id, .texte($0)) }
        default:
            EmptyView()
        }
    }
}

// Le nombre est envoyé avec Entrée ou en quittant le champ, pas à chaque
// chiffre : en tapant 250, 2 puis 25 seraient sinon appliqués au bot.
struct ChampNombre: View {
    var reglage: Reglage
    var valeur: Int
    var envoyer: (Int) -> Void
    @State private var texte = ""
    @FocusState private var ici: Bool

    private var pas: Int { reglage.unite == "kamas" ? (valeur >= 1_000_000 ? 500_000 : 10_000) : (reglage.unite ?? "").hasPrefix("%") ? 5 : 1 }

    var body: some View {
        VStack(alignment: .trailing, spacing: 3) {
            HStack(spacing: 2) {
                bouton("minus", "Diminuer \(reglage.nom)") { envoyer(borner(valeur - pas)) }.disabled(valeur <= (reglage.min ?? .min))
                TextField("", text: $texte)
                    .textFieldStyle(.plain).multilineTextAlignment(.center).focused($ici)
                    .font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(encre)
                    .frame(width: 88)
                    .onSubmit(valider)
                    .accessibilityLabel(reglage.nom)
                bouton("plus", "Augmenter \(reglage.nom)") { envoyer(borner(valeur + pas)) }.disabled(valeur >= (reglage.max ?? .max))
            }
            .padding(3)
            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(ici ? or : .clear, lineWidth: 1.5))
            if let u = reglage.unite { Text(u).font(.system(size: 10)).foregroundStyle(douce).lineLimit(1).frame(maxWidth: 136, alignment: .trailing).help(u) }
        }
        .onAppear { texte = nombre(Double(valeur)) }
        .onChange(of: valeur) { if !ici { texte = nombre(Double(valeur)) } }
        .onChange(of: ici) { if !ici { valider() } else { texte = String(valeur) } }
        .onDisappear { if ici { valider() } }
    }

    private func borner(_ n: Int) -> Int { Swift.min(reglage.max ?? .max, Swift.max(reglage.min ?? .min, n)) }

    private func valider() {
        // Les espaces des milliers, sinon seulement un nombre entier.
        if let n = Int(texte.filter { !$0.isWhitespace }) {
            let bon = borner(n)
            if bon != valeur { envoyer(bon) }
            texte = ici ? String(bon) : nombre(Double(bon))
        } else {
            texte = ici ? String(valeur) : nombre(Double(valeur))
        }
    }

    private func bouton(_ image: String, _ aide: String, _ action: @escaping () -> Void) -> some View {
        Button { ici = false; action() } label: {
            Image(systemName: image).font(.system(size: 10, weight: .bold)).foregroundStyle(encre).frame(width: 26, height: 26).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(aide)
    }
}

struct ChampTexte: View {
    var nom: String
    var valeur: String
    var envoyer: (String) -> Void
    @State private var texte = ""
    var body: some View {
        TextField("", text: $texte).textFieldStyle(.roundedBorder).frame(width: 140)
            .onAppear { texte = valeur }
            .onSubmit { if texte != valeur { envoyer(texte) } }
            .accessibilityLabel(nom)
    }
}

// Les îles du script (lib/islands.js), une case chacune : allumée si elle est
// débloquée pour ce personnage.
struct ChoixIles: View {
    var ids: [Int]
    var envoyer: ([Int]) -> Void
    private let iles = [(46, "Otomaï"), (48, "Frigost"), (61, "Saharach"), (78, "Pandala"), (2, "Moon"), (1, "Wabbits et Cawotte"), (93, "Valonia"), (30, "Minotoror")]

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 2), alignment: .leading, spacing: 6) {
            ForEach(iles, id: \.0) { id, nom in
                let ouverte = ids.contains(id)
                Button { envoyer(ouverte ? ids.filter { $0 != id } : ids + [id]) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: ouverte ? "checkmark.circle.fill" : "lock.fill").font(.system(size: 12, weight: .semibold)).frame(width: 16)
                            .foregroundStyle(ouverte ? or : douce)
                        Text(nom).font(.system(size: 12, weight: .medium)).foregroundStyle(ouverte ? encre : encre.opacity(0.75)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(ouverte ? or.opacity(0.16) : .white.opacity(0.05), in: RoundedRectangle(cornerRadius: 9))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(ouverte ? "\(nom) : débloquée. Clique pour la bloquer." : "\(nom) : bloquée. Clique quand ce personnage l'a débloquée.")
                .accessibilityLabel(nom).accessibilityValue(ouverte ? "Débloquée" : "Bloquée").accessibilityAddTraits(.isToggle)
            }
        }
    }
}

// Des objets, zones ou donjons, choisis par leur nom.
struct ChoixNoms: View {
    @ObservedObject var modele: Modele
    var table: String
    var ids: [Int]
    var plusieurs: Bool
    var envoyer: ([Int]) -> Void
    @State private var noms: [Int: String] = [:]
    @State private var recherche = ""
    @State private var trouves: [(Int, String)] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(ids, id: \.self) { id in
                HStack(spacing: 8) {
                    Text(noms[id] ?? "n° \(id)").font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1)
                    Spacer(minLength: 4)
                    Button { envoyer(ids.filter { $0 != id }) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(douce) }
                        .buttonStyle(.plain).help("Enlever").accessibilityLabel("Enlever \(noms[id] ?? "n° \(id)")")
                }
                .padding(.horizontal, 10).padding(.vertical, 5).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 8))
            }
            HStack(spacing: 7) {
                Image(systemName: "magnifyingglass").font(.system(size: 11)).foregroundStyle(douce)
                TextField(plusieurs ? "Ajouter par son nom" : "Changer par son nom", text: $recherche)
                    .textFieldStyle(.plain).font(.system(size: 12)).foregroundStyle(encre)
            }
            .padding(.horizontal, 10).padding(.vertical, 6).background(.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 8))
            ForEach(trouves.filter { !ids.contains($0.0) }.prefix(5), id: \.0) { id, nom in
                Button {
                    noms[id] = nom
                    recherche = ""
                    trouves = []
                    envoyer(plusieurs ? ids + [id] : [id])
                } label: {
                    Label(nom, systemImage: "plus").font(.system(size: 12)).foregroundStyle(encre).lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 3).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .task(id: ids) { noms.merge(await modele.noms(table, ids)) { $1 } }
        .task(id: recherche) {
            let q = recherche.trimmingCharacters(in: .whitespaces)
            guard q.count >= 2 else { trouves = []; return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            let r = await modele.chercher(table, q)
            if !Task.isCancelled { trouves = r }
        }
    }
}

private struct ColonnesReglages: View {
    var reglages: [Reglage]
    @ObservedObject var modele: Modele

    var body: some View {
        let tous = Array(reglages.enumerated())
        HStack(alignment: .top, spacing: 10) {
            ForEach(0..<2, id: \.self) { cote in
                VStack(spacing: 10) {
                    ForEach(tous.filter { $0.offset % 2 == cote }.map(\.element)) { r in
                        LigneReglage(modele: modele, reglage: r).id("\(modele.botActuel)/\(r.id)")
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
    }
}
