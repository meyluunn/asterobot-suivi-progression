// Suivi du bot : une fenêtre qui montre ce que fait le bot Dofus. Elle lit
// l'API locale d'Asterobot et n'envoie que les réglages changés à la main.
import AppKit
import SwiftUI

// MARK: - Données

struct Ressource: Codable, Hashable { var name: String; var icon: Int?; var have: Double; var need: Double }
// Un moyen essayé pour obtenir une ressource : bloquant (ok faux, avec pourquoi) ou retenu.
struct Maillon: Codable, Hashable { var way: String; var why: String?; var ok: Bool; var kind: String? }
struct Etape: Codable, Hashable { var title: String; var kind: String?; var item: Int?; var icon: Int?; var job: Int?; var detail: String?; var have: Double?; var need: Double?; var parts: [Ressource]?; var chain: [Maillon]?; var harvestable: Bool?; var purpose: String? }
struct Action: Codable, Hashable { var kind: String; var icon: Int?; var date: Double; var text: String }
struct Bonus: Codable, Hashable { var name: String; var value: Double; var max: Double?; var action: Int? }
struct Piece: Codable, Hashable { var slot: Int?; var item: Int; var icon: Int?; var name: String; var level: Int; var have: Bool?; var effects: [Bonus]? }
struct ObjetSac: Codable, Hashable { var uid: Int; var item: Int; var icon: Int?; var name: String; var quantity: Int; var level: Int; var category: Int; var type: String }
struct Caracteristique: Codable, Hashable { var id: Int; var name: String; var total: Double; var base: Double; var equipment: Double; var visible: Bool }
struct Attente: Codable, Hashable { var tier: Int; var elements: [String] }
struct TrancheStuff: Codable, Hashable { var tier: Int; var pieces: [Piece] }
struct Parcours: Codable, Hashable { var element: String; var tiers: [Int]; var done: Int; var target: Int?; var pieces: [Piece]; var details: [TrancheStuff]?; var waits: Attente? }
extension Parcours {
    func pieces(de niveau: Int) -> [Piece] {
        if let tranche = details?.first(where: { $0.tier == niveau }), !tranche.pieces.isEmpty {
            return tranche.pieces
        }
        return niveau == target ? pieces : []
    }
}
struct XP: Codable, Hashable { var now: Double; var floor: Double; var next: Double }
struct Vue: Codable {
    var id: String?; var name: String?; var breed: String?; var breedId: Int?; var female: Bool?; var paths: [Parcours]?; var level: Int?; var xp: XP?; var kamas: Double?
    var life: Double?; var maxLife: Double?; var weight: Double?; var maxWeight: Double?
    var zone: String?; var mapX: Int?; var mapY: Int?; var room: String?; var limits: String?; var fighting: Bool?; var doing: String?
    var goal: [Etape]?; var next: [Etape]?; var history: [Action]?; var gear: [Piece]?
    var fights: [BilanCombat]?
    var elements: [String]?; var element: String?; var updated: Double?
    var inventory: [ObjetSac]?; var characteristics: [Caracteristique]?
    var notices: [Avis]?
    var buyRequestedItem: Int?; var buyRequestedCraft: Int?; var buyRequestPhase: String?
}
struct Metier: Codable, Hashable {
    var jobId: Int
    var level = 0
    var experience = 0.0
    var levelExperience = 0.0
    var nextLevelExperience = 0.0

    // Asterobot n'envoie pas toujours toutes les valeurs.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        jobId = try c.decode(Int.self, forKey: .jobId)
        level = try c.decodeIfPresent(Int.self, forKey: .level) ?? 0
        experience = try c.decodeIfPresent(Double.self, forKey: .experience) ?? 0
        levelExperience = try c.decodeIfPresent(Double.self, forKey: .levelExperience) ?? 0
        nextLevelExperience = try c.decodeIfPresent(Double.self, forKey: .nextLevelExperience) ?? 0
    }
}
private struct ListeMetiers: Codable { var jobs: [Metier]? }

enum Etat { case ferme, horsLigne, mitm, arrete, enJeu
    var texte: String {
        switch self {
        case .ferme: return "Asterobot est fermé"
        case .horsLigne: return "Déconnecté"
        case .mitm: return "Mode MITM"
        case .arrete: return "Script arrêté"
        case .enJeu: return "En jeu"
        }
    }
    var couleur: Color { self == .enJeu ? .green : self == .mitm ? .blue : self == .arrete ? .orange : .gray }
}

@MainActor final class Modele: ObservableObject {
    @Published var vue = Vue()
    @Published var metiers: [Metier] = []
    @Published var ongletPersonnage = "metiers"
    @Published var inventairePorte = false
    @Published var journalCombats = false
    @Published var etat = Etat.ferme
    // Le tableau de bord, ou la mini-barre toujours visible.
    @Published var mini = UserDefaults.standard.bool(forKey: "mini") {
        didSet { if !essai { UserDefaults.standard.set(mini, forKey: "mini") }; surChangement?() }
    }
    var essai = false { didSet { pilote.essai = essai } }
    let pilote = Pilote()

    enum Page: Equatable { case tableau, kamas, reglages, notifications, progres(Int?), inventaire, caracteristiques }
    @Published var page = Page.tableau { didSet { if page != oldValue { erreurReglage = nil; enregistre = false } } }
    @Published var mouvements: [Mouvement] = []
    private let archives = Archives<Mouvement>()
    private let archivesCombats = Archives<BilanCombat>(dossierDonnees + "/combats")
    // La progression : XP et niveaux du personnage et des métiers, récoltes, fabrications.
    @Published var avancees: [Mouvement] = []
    private let archivesProgres = Archives<Mouvement>(ProcessInfo.processInfo.environment["SUIVI_PROGRES"] ?? dossierDonnees + "/progres")
    private var recentsProgres: [Mouvement] = []

    // Les notifications, gardées sur ce Mac, et la date de la dernière lecture.
    @Published var avis: [Avis] = []
    @Published var avisVus = UserDefaults.standard.double(forKey: "avisVus")
    private let carnet = CarnetAvis()
    var avisNonVus: Int { avis.filter { $0.last > avisVus }.count }
    func marquerAvisVus() {
        let dernier = avis.map(\.last).max() ?? 0
        guard dernier > avisVus else { return }
        avisVus = dernier
        if !essai { UserDefaults.standard.set(dernier, forKey: "avisVus") }
    }
    func effacerAvis(_ ids: [String]) {
        avis = essai ? avis.filter { !ids.contains($0.id) } : carnet.effacer(ids)
    }

    // Les réglages, et leurs envois. Une lecture partie avant un envoi est
    // ignorée : elle remettrait l'ancienne valeur à l'écran.
    @Published var reglages: [Reglage] = []
    @Published var envois = 0
    @Published var enregistre = false
    @Published var erreurReglage: String?
    @Published var botActuel = ""
    private var version = ""
    private var generation = 0
    private var dernierEnvoi: Task<Void, Never>?
    var farmKamas: Bool { reglages.first { $0.id == "modeKamas" }?.valeur == .oui(true) }
    var surChangement: (() -> Void)?
    var surMasquer: (() -> Void)?
    var api = "http://127.0.0.1:8080/api/botmanager"
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 4
        return URLSession(configuration: c)
    }()

    private func lire(_ chemin: String) async -> Data? {
        guard let url = URL(string: api + chemin), let (data, reponse) = try? await session.data(from: url),
              (reponse as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }

    func suivre() async {
        while !Task.isCancelled {
            await actualiser()
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }

    private var suivi = ""

    // Les données du personnage écrit en dernier par ce bot.
    private func derniere(_ chemin: String) async -> (Vue?, [Mouvement]) {
        guard let memoire = await lire("/\(chemin)/memory") else { return (nil, []) }
        let vue = Self.plusRecente(memoire)
        if let id = vue?.id { recentsProgres = Self.recents(memoire, id, cle: "progression-progres") }
        return (vue, vue?.id.map { Self.recents(memoire, $0) } ?? [])
    }

    // Les derniers mouvements de kamas de ce personnage.
    nonisolated static func recents(_ memoire: Data, _ id: String, cle: String = "progression-kamas") -> [Mouvement] {
        guard let entrees = (try? JSONSerialization.jsonObject(with: memoire) as? [String: Any])?["entries"] as? [[String: Any]],
              let valeur = entrees.first(where: { $0["key"] as? String == "\(cle)/\(id)" })?["value"],
              JSONSerialization.isValidJSONObject(valeur), let brut = try? JSONSerialization.data(withJSONObject: valeur),
              let livre = try? JSONDecoder().decode(Livre<Mouvement>.self, from: brut) else { return [] }
        return livre.ops
    }

    // Les envois se suivent dans l'ordre des clics, toujours vers le bot affiché
    // au moment du clic.
    func changer(_ id: String, _ valeur: Valeur) {
        changer([id: valeur], nom: reglages.first(where: { $0.id == id })?.nom ?? id)
    }

    func changer(_ valeurs: [String: Valeur], nom: String) {
        var nouveaux = reglages
        var modifications: [String: Any] = [:]
        for (id, valeur) in valeurs {
            guard let i = nouveaux.firstIndex(where: { $0.id == id }), nouveaux[i].valeur != valeur, let json = valeur.json else { continue }
            nouveaux[i].valeur = valeur
            modifications[id] = json
        }
        guard !modifications.isEmpty else { return }
        reglages = nouveaux
        guard !essai, !botActuel.isEmpty else { return }
        let bot = botActuel
        let avant = dernierEnvoi
        generation += 1
        envois += 1
        enregistre = false
        erreurReglage = nil
        dernierEnvoi = Task {
            await avant?.value
            let erreur = await envoyer(bot, ["package": "progression", "values": modifications])
            envois -= 1
            generation += 1
            if let erreur { erreurReglage = "\(nom) : \(erreur)" }
            if envois == 0 {
                enregistre = erreurReglage == nil
                // La vraie valeur, y compris après un refus.
                await lireReglages(bot)
            }
        }
    }

    private func envoyer(_ bot: String, _ corps: [String: Any]) async -> String? {
        guard let url = URL(string: "\(api)/\(bot)/parameters"), let data = try? JSONSerialization.data(withJSONObject: corps) else { return "envoi impossible" }
        var demande = URLRequest(url: url)
        demande.httpMethod = "PUT"
        demande.setValue("application/json", forHTTPHeaderField: "Content-Type")
        demande.httpBody = data
        guard let (reponse, http) = try? await session.data(for: demande) else { return "Asterobot ne répond pas" }
        if (http as? HTTPURLResponse)?.statusCode == 200 { return nil }
        return (try? JSONSerialization.jsonObject(with: reponse) as? [String: Any])?["message"] as? String ?? "refusé par Asterobot"
    }

    private func lireReglages(_ bot: String) async {
        let depart = generation
        let lus = await lire("/\(bot)/parameters").flatMap(Reglage.lire)
        if envois == 0, depart == generation, bot == botActuel, let lus, lus != reglages { reglages = lus }
    }

    // Les noms des données du jeu, dans la version du bot.
    private var donnees: String { api.replacingOccurrences(of: "/botmanager", with: "/gamedata/dofus/dofus3/windows/\(version)") }

    func chercher(_ table: String, _ texte: String) async -> [(Int, String)] {
        var c = URLComponents(string: "\(donnees)/names/fr")
        c?.queryItems = [.init(name: "q", value: texte), .init(name: "table", value: table), .init(name: "limit", value: "20")]
        guard !version.isEmpty, let url = c?.url, let (data, _) = try? await session.data(from: url),
              let lignes = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["hits"] as? [[String: Any]] else { return [] }
        return lignes.compactMap { l in
            guard let id = (l["id"] as? NSNumber)?.intValue, let nom = l["name"] as? String else { return nil }
            return (id, nom)
        }
    }

    // Les ressources qu'un métier récolte, avec leur niveau : (objet, nom, niveau).
    func ressources(_ job: Int) async -> [(Int, String, Int, Int)] {
        guard !version.isEmpty, job > 0, let url = URL(string: "\(donnees)/query") else { return [] }
        var demande = URLRequest(url: url)
        demande.httpMethod = "POST"
        demande.setValue("application/json", forHTTPHeaderField: "Content-Type")
        demande.httpBody = try? JSONSerialization.data(withJSONObject: [
            "sql": "SELECT k.gathered_ressource_item, MIN(k.level_min), n.name, MAX(x.icon_id) FROM skills k JOIN items x ON x._id = k.gathered_ressource_item JOIN _names n ON n.record_table = 'items' AND n.record_id = k.gathered_ressource_item AND n.language = 'fr' AND n.ordinal = 0 WHERE k.parent_job_id = ? AND k.gathered_ressource_item > 0 GROUP BY k.gathered_ressource_item ORDER BY MIN(k.level_min), n.name",
            "params": [job], "limit": 200,
        ] as [String: Any])
        guard let (data, _) = try? await session.data(for: demande),
              let lignes = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["rows"] as? [[Any]] else { return [] }
        return lignes.compactMap { l in
            guard l.count == 4, let id = (l[0] as? NSNumber)?.intValue, let niveau = (l[1] as? NSNumber)?.intValue, let nom = l[2] as? String else { return nil }
            return (id, nom, niveau, (l[3] as? NSNumber)?.intValue ?? 0)
        }
    }

    func noms(_ table: String, _ ids: [Int]) async -> [Int: String] {
        guard !version.isEmpty, !ids.isEmpty, let url = URL(string: "\(donnees)/query") else { return [:] }
        let marques = ids.map { _ in "?" }.joined(separator: ",")
        var demande = URLRequest(url: url)
        demande.httpMethod = "POST"
        demande.setValue("application/json", forHTTPHeaderField: "Content-Type")
        demande.httpBody = try? JSONSerialization.data(withJSONObject: [
            "sql": "SELECT record_id, name FROM _names WHERE record_table = ? AND language = 'fr' AND ordinal = 0 AND record_id IN (\(marques))",
            "params": [table] + ids, "limit": 500,
        ] as [String: Any])
        guard let (data, _) = try? await session.data(for: demande),
              let lignes = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["rows"] as? [[Any]] else { return [:] }
        return Dictionary(lignes.compactMap { l in
            guard l.count == 2, let id = (l[0] as? NSNumber)?.intValue, let nom = l[1] as? String else { return nil }
            return (id, nom)
        }, uniquingKeysWith: { a, _ in a })
    }

    nonisolated static func plusRecente(_ memoire: Data) -> Vue? {
        guard let entrees = (try? JSONSerialization.jsonObject(with: memoire) as? [String: Any])?["entries"] as? [[String: Any]] else { return nil }
        guard let recente = entrees.filter({ entree in
            guard let cle = entree["key"] as? String else { return false }
            return cle == "progression-vue/etat" || cle.hasPrefix("progression-vue/etat/")
        }).max(by: { (($0["value"] as? [String: Any])?["updated"] as? NSNumber)?.doubleValue ?? 0
            < (($1["value"] as? [String: Any])?["updated"] as? NSNumber)?.doubleValue ?? 0 }),
              var valeur = recente["value"] as? [String: Any] else { return nil }

        if let id = valeur["id"] as? String {
            for (champ, cle) in [("inventory", "inventaire"), ("characteristics", "caracteristiques"), ("gear", "equipement")] {
                if let morceau = entrees.first(where: { $0["key"] as? String == "progression-vue/\(cle)/\(id)" })?["value"] {
                    valeur[champ] = morceau
                }
            }
            let prefixe = "progression-vue/parcours/\(id)/"
            let parcours = entrees.compactMap { entree -> (Int, Any)? in
                guard let cle = entree["key"] as? String, cle.hasPrefix(prefixe),
                      let index = Int(cle.dropFirst(prefixe.count)), let morceau = entree["value"] else { return nil }
                return (index, morceau)
            }.sorted { $0.0 < $1.0 }
            if !parcours.isEmpty { valeur["paths"] = parcours.map(\.1) }
        }
        guard JSONSerialization.isValidJSONObject(valeur), let brut = try? JSONSerialization.data(withJSONObject: valeur) else { return nil }
        guard var vue = try? JSONDecoder().decode(Vue.self, from: brut) else { return nil }
        if let id = vue.id,
           let valeur = entrees.first(where: { $0["key"] as? String == "progression-combats/\(id)" })?["value"],
           JSONSerialization.isValidJSONObject(valeur),
           let donnees = try? JSONSerialization.data(withJSONObject: valeur),
           let livre = try? JSONDecoder().decode(Livre<BilanCombat>.self, from: donnees) {
            vue.fights = livre.ops
        }
        return vue
    }

    private func nomPersonnage(_ bot: [String: Any], _ vue: Vue) -> String? {
        guard let id = vue.id else { return nil }
        let cle = "personnage-nom/\(id)"
        if let nom = vue.name, !nom.isEmpty {
            if !essai { UserDefaults.standard.set(nom, forKey: cle) }
            return nom
        }
        if let nom = UserDefaults.standard.string(forKey: cle), !nom.isEmpty { return nom }
        guard let session = bot["gameSession"] as? [String: Any],
              let serveur = (session["selectedServerId"] as? NSNumber)?.intValue ?? (bot["lastServerId"] as? NSNumber)?.intValue,
              let serveurs = session["servers"] as? [[String: Any]],
              let personnages = serveurs.first(where: { ($0["id"] as? NSNumber)?.intValue == serveur })?["characters"] as? [[String: Any]] else { return nil }
        let memesNiveaux = personnages.filter { ($0["level"] as? NSNumber)?.intValue == vue.level }
        let choix = memesNiveaux.count == 1 ? memesNiveaux.first
            : personnages.max { ($0["lastConnectionDate"] as? String ?? "") < ($1["lastConnectionDate"] as? String ?? "") }
        guard let nom = choix?["name"] as? String, !nom.isEmpty else { return nil }
        if !essai { UserDefaults.standard.set(nom, forKey: cle) }
        return nom
    }

    func actualiser() async {
        guard let data = await lire(""), let json = try? JSONSerialization.jsonObject(with: data) else { etat = .ferme; pilote.noter(nil, ouvert: false); return }
        let bots = json as? [[String: Any]] ?? (json as? [String: Any])?["bots"] as? [[String: Any]] ?? []
        guard !bots.isEmpty else { etat = .horsLigne; pilote.noter(nil, ouvert: true); return }

        // Le bot qui joue passe devant, puis celui qui a écrit en dernier. Sur
        // un bot, le personnage en cours est le dernier écrit.
        var choix: (bot: [String: Any], chemin: String, rang: Int, prefere: Bool, vue: Vue?, recents: [Mouvement])?
        for un in bots {
            guard let chemin = (un["name"] as? String)?.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-_"))) else { continue }
            let rang = un["behaviorRunning"] as? Bool == true ? 2 : un["networkState"] as? String == "disconnected" ? 0 : 1
            let prefere = un["name"] as? String == pilote.nomPrecedent
            let (lue, recents) = await derniere(chemin)
            if let c = choix, (c.rang, c.prefere ? 1 : 0, c.vue?.updated ?? 0) >= (rang, prefere ? 1 : 0, lue?.updated ?? 0) { continue }
            choix = (un, chemin, rang, prefere, lue, recents)
        }
        guard let (bot, chemin, _, _, lue, recents) = choix else { etat = .horsLigne; pilote.noter(nil, ouvert: true); return }
        pilote.noter(bot, ouvert: true)

        let qui = chemin + "/" + (lue?.id ?? "")
        if qui != suivi {
            // Rien de l'ancien personnage ne doit rester affiché.
            suivi = qui
            metiers = []
            mouvements = []
            avancees = []
            avis = []
            if lue == nil { vue = Vue() }
        }
        if chemin != botActuel {
            botActuel = chemin
            reglages = []
        }
        version = bot["gameVersion"] as? String ?? ""
        await lireReglages(chemin)
        if page == .kamas, let id = lue?.id {
            let tous = archives.lire(id, recents: recents)
            if tous != mouvements { mouvements = tous }
        }
        if case .progres = page, let id = lue?.id {
            let tous = archivesProgres.lire(id, recents: recentsProgres)
            if tous != avancees { avancees = tous }
        }
        if var lue {
            lue.name = nomPersonnage(bot, lue)
            if let id = lue.id, journalCombats, page == .tableau, !essai {
                lue.fights = archivesCombats.lire(id, recents: lue.fights ?? [])
            }
            vue = lue
        }
        if let id = lue?.id {
            let tous = essai ? (lue?.notices ?? []) : carnet.fusionner(id, lue?.notices ?? [])
            if !essai { AlertesMac.partagees.signaler(tous) }
            if tous != avis { avis = tous }
        }
        if let data = await lire("/\(chemin)/jobs"), let liste = try? JSONDecoder().decode(ListeMetiers.self, from: data), let lus = liste.jobs, !lus.isEmpty {
            metiers = lus.sorted { ($0.level, $0.experience) > ($1.level, $1.experience) }
        }

        let reseau = bot["networkState"] as? String ?? ""
        let recent = Date().timeIntervalSince1970 * 1000 - (vue.updated ?? 0) < 40_000
        let combatInfo = bot["behaviorRunning"] as? Bool == true
            ? (await lire("/\(chemin)/fight")).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            : nil
        let combat = combatInfo?["playing"] as? Bool == true
        if combat {
            let dernier = (combatInfo?["log"] as? [[String: Any]])?.last
            let tours = (dernier?["decisions"] as? [[String: Any]])?.compactMap { ($0["round"] as? NSNumber)?.intValue } ?? []
            let tour = tours.max() ?? 0
            if !recent || vue.fighting != true || !(vue.doing ?? "").contains("tour") {
                vue.doing = tour > 0 ? "En combat · tour \(tour)" : "En combat · placement"
            }
            vue.fighting = true
        } else if !recent && bot["behaviorRunning"] as? Bool == true {
            vue.doing = "Actualisation du suivi…"
            vue.fighting = false
        }
        if bot["sessionShared"] as? Bool == true || reseau == "waitingForClient" { etat = .mitm }
        else if reseau != "connected" { etat = .horsLigne }
        else { etat = bot["behaviorRunning"] as? Bool == true ? .enJeu : .arrete }
    }
}

// MARK: - Apparence

let fond = Color(red: 0.075, green: 0.082, blue: 0.118)
let fondHaut = Color(red: 0.125, green: 0.137, blue: 0.196)
let encre = Color.white
let douce = Color.white.opacity(0.64)
let or = Color(red: 1.0, green: 0.78, blue: 0.36)

@MainActor enum Images {
    static var dossier: String = {
        let dedans = Bundle.main.resourceURL?.appendingPathComponent("images").path ?? ""
        let app = FileManager.default.fileExists(atPath: dedans) ? dedans : dossierDonnees + "/images"
        return ProcessInfo.processInfo.environment["SUIVI_IMAGES"] ?? app
    }()
    private static var cache: [String: NSImage?] = [:]
    static func lire(_ chemin: String) -> NSImage? {
        if let deja = cache[chemin] { return deja }
        let image = NSImage(contentsOfFile: "\(dossier)/\(chemin).png")
        cache[chemin] = image
        return image
    }
    static func objet(_ n: Int?) -> NSImage? { n.flatMap { lire("items/\($0)") } }
    static func metier(_ n: Int?) -> NSImage? { n.flatMap { imagesMetiers[$0] }.flatMap { lire("jobs/\($0)") } }
    static func portrait(_ v: Vue) -> NSImage? { v.breedId.flatMap { lire("heads/\($0 * 10 + (v.female == true ? 1 : 0))") } }
}

func nombre(_ n: Double?) -> String {
    guard let n else { return "–" }
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.locale = Locale(identifier: "fr_FR")
    f.maximumFractionDigits = 0
    return f.string(from: NSNumber(value: n)) ?? "\(Int(n))"
}

func depuis(_ ms: Double) -> String {
    let s = max(0, Date().timeIntervalSince1970 - ms / 1000)
    if s < 60 { return "à l'instant" }
    if s < 3600 { return "\(Int(s / 60)) min" }
    if s < 86400 { return "\(Int(s / 3600)) h" }
    return "\(Int(s / 86400)) j"
}

func style(_ genre: String?) -> (String, Color) {
    switch genre ?? "" {
    case "combat": return ("bolt.fill", Color(red: 1, green: 0.42, blue: 0.4))
    case "mort": return ("heart.slash.fill", Color(red: 1, green: 0.42, blue: 0.4))
    case "metier": return ("hammer.fill", .orange)
    case "fabrication": return ("wrench.and.screwdriver.fill", .orange)
    case "equipement": return ("shield.fill", Color(red: 0.6, green: 0.62, blue: 1))
    case "recherche": return ("magnifyingglass", .teal)
    case "donjon": return ("door.left.hand.closed", .purple)
    case "achat": return ("cart.fill", .green)
    case "vente": return ("tag.fill", .green)
    case "kamas": return ("circle.circle.fill", or)
    case "banque": return ("building.columns.fill", .brown)
    case "niveau": return ("star.fill", or)
    case "zone": return ("map.fill", .teal)
    case "objet": return ("shippingbox.fill", .orange)
    case "zaap": return ("sparkles", Color(red: 0.6, green: 0.62, blue: 1))
    case "trajet": return ("point.topleft.down.to.point.bottomright.curvepath.fill", .teal)
    case "blocage": return ("exclamationmark.triangle.fill", .orange)
    case "arret": return ("stop.circle.fill", Color(red: 1, green: 0.42, blue: 0.4))
    case "astuce": return ("lightbulb.fill", Color(red: 0.95, green: 0.55, blue: 0.85))
    case let g where g.hasPrefix("recolte"): return ("leaf.fill", .green)
    default: return ("circle.fill", .gray)
    }
}

func couleurElement(_ e: String?) -> Color {
    switch e ?? "" {
    case "air": return Color(red: 0.36, green: 0.84, blue: 0.5)
    case "eau": return Color(red: 0.32, green: 0.72, blue: 1)
    case "feu": return Color(red: 1, green: 0.45, blue: 0.36)
    case "terre": return Color(red: 0.82, green: 0.6, blue: 0.38)
    default: return Color(red: 0.6, green: 0.62, blue: 1)
    }
}

func partXP(_ xp: XP?) -> Double {
    guard let xp, xp.next > xp.floor else { return 0 }
    return (xp.now - xp.floor) / (xp.next - xp.floor)
}

func part(_ a: Double?, _ b: Double?) -> Double {
    guard let a, let b, b > 0 else { return 0 }
    return a / b
}

struct Barre: View {
    var part: Double
    var couleur: Color
    var hauteur: CGFloat = 6
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.1))
                Capsule().fill(couleur.gradient).frame(width: part > 0 ? max(hauteur, g.size.width * min(1, part)) : 0)
            }
        }
        .frame(height: hauteur)
        .animation(.easeOut(duration: 0.5), value: part)
    }
}

struct Vignette: View {
    var image: NSImage?
    var genre: String?
    var taille: CGFloat
    var body: some View {
        let (symbole, couleur) = style(genre)
        ZStack {
            RoundedRectangle(cornerRadius: taille * 0.26).fill(image == nil ? couleur.opacity(0.18) : .white.opacity(0.07))
            if let image {
                Image(nsImage: image).resizable().interpolation(.high).scaledToFit().padding(taille * 0.08)
            } else {
                Image(systemName: symbole).font(.system(size: taille * 0.44, weight: .semibold)).foregroundStyle(couleur)
            }
        }
        .frame(width: taille, height: taille)
        .accessibilityHidden(true)
    }
}

struct Carte<Contenu: View>: View {
    var titre: String
    var note: String?
    @ViewBuilder var contenu: Contenu
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(titre).font(.system(size: 13, weight: .semibold, design: .rounded)).foregroundStyle(encre)
                Spacer()
                if let note { Text(note).font(.system(size: 11)).foregroundStyle(douce).lineLimit(1) }
            }
            contenu
            Spacer(minLength: 0)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(.white.opacity(0.055), lineWidth: 1))
    }
}

struct Bouton: View {
    var image: String
    var aide: String
    var action: () -> Void
    @State private var dessus = false
    var body: some View {
        Button(action: action) {
            Image(systemName: image).font(.system(size: 12, weight: .semibold)).foregroundStyle(dessus ? encre : douce)
                .frame(width: 28, height: 28).background(.white.opacity(dessus ? 0.14 : 0.06), in: Circle()).contentShape(Circle())
        }
        .buttonStyle(.plain).onHover { dessus = $0 }.help(aide).accessibilityLabel(aide)
    }
}

struct Portrait: View {
    var vue: Vue
    var taille: CGFloat
    var body: some View {
        let c = couleurElement(vue.element)
        ZStack {
            Circle().fill(LinearGradient(colors: [c.opacity(0.55), c.opacity(0.14)], startPoint: .top, endPoint: .bottom))
            if let image = Images.portrait(vue) {
                Image(nsImage: image).resizable().interpolation(.high).scaledToFit().padding(.top, taille * 0.06).clipShape(Circle())
            } else {
                Text(String((vue.breed ?? "?").prefix(1))).font(.system(size: taille * 0.42, weight: .bold, design: .rounded)).foregroundStyle(encre)
            }
            Circle().stroke(.white.opacity(0.1), lineWidth: 4)
            Circle().trim(from: 0, to: min(1, partXP(vue.xp))).stroke(c, style: StrokeStyle(lineWidth: 4, lineCap: .round)).rotationEffect(.degrees(-90))
                .animation(.easeOut(duration: 0.5), value: partXP(vue.xp))
        }
        .frame(width: taille, height: taille)
        .accessibilityHidden(true)
    }
}

struct PastilleEtat: View {
    var etat: Etat
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(etat.couleur).frame(width: 7, height: 7)
            Text(etat.texte).font(.system(size: 11, weight: .semibold)).foregroundStyle(encre)
        }
        .fixedSize()
        .padding(.horizontal, 9).padding(.vertical, 4).background(etat.couleur.opacity(0.18), in: Capsule())
    }
}

struct Mesure: View {
    var titre: String
    var valeur: String
    var part: Double
    var couleur: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                Text(titre).foregroundStyle(douce)
                Spacer(minLength: 4)
                Text(valeur).foregroundStyle(encre).monospacedDigit().lineLimit(1)
            }
            .font(.system(size: 11, weight: .medium))
            Barre(part: part, couleur: couleur)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Tableau de bord

func positionPersonnage(_ vue: Vue) -> String {
    let zone = vue.zone?.isEmpty == false ? vue.zone! : "Zone inconnue"
    guard let x = vue.mapX, let y = vue.mapY else { return "\(zone) · coordonnées indisponibles" }
    return "\(zone) · [\(x),\(y)]"
}

struct Entete: View {
    @ObservedObject var modele: Modele
    var body: some View {
        let v = modele.vue
        HStack(spacing: 16) {
            Portrait(vue: v, taille: 60)
            VStack(alignment: .leading, spacing: 3) {
                Text(v.name ?? "Mon personnage").font(.system(size: 22, weight: .bold, design: .rounded)).foregroundStyle(encre).lineLimit(1)
                    .help(v.name ?? "Mon personnage")
                Button { modele.page = modele.page == .progres(nil) ? .tableau : .progres(nil) } label: {
                    HStack(spacing: 4) {
                        Text("\(v.breed ?? "Classe inconnue"), niveau \(v.level.map(String.init) ?? "–")").font(.system(size: 13)).foregroundStyle(douce)
                        Image(systemName: "chart.bar.fill").font(.system(size: 9)).foregroundStyle(douce.opacity(0.7))
                    }
                }
                .buttonStyle(.plain)
                .help("Voir l'évolution du personnage : niveaux et XP par heure, jour, semaine, mois ou année")
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Image(systemName: "mappin.circle.fill").foregroundStyle(couleurElement(v.element))
                    Text(v.zone?.isEmpty == false ? v.zone! : "Zone inconnue").lineLimit(2)
                    if let x = v.mapX, let y = v.mapY {
                        Text("[\(x),\(y)]").foregroundStyle(encre).monospacedDigit().fixedSize()
                    }
                }
                .font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
                .help(positionPersonnage(v))
                .accessibilityElement(children: .ignore).accessibilityLabel(positionPersonnage(v))
                HStack(spacing: 6) {
                    PastilleEtat(etat: modele.etat)
                    PastilleMode(modele: modele)
                }
            }
            .frame(minWidth: 165, idealWidth: 220, maxWidth: 245, alignment: .leading)
            VStack(spacing: 10) {
                Mesure(titre: "XP", valeur: v.xp.map { "\(nombre($0.now - $0.floor)) / \(nombre($0.next - $0.floor)), \(Int(partXP($0) * 100)) %" } ?? "pas encore connue", part: partXP(v.xp), couleur: couleurElement(v.element))
                HStack(spacing: 18) {
                    Mesure(titre: "Vie", valeur: v.life.map { "\(nombre($0)) / \(nombre(v.maxLife))" } ?? "–", part: part(v.life, v.maxLife), couleur: Color(red: 1, green: 0.38, blue: 0.4))
                    Mesure(titre: "Sacs", valeur: v.weight == nil ? "–" : "\(Int(part(v.weight, v.maxWeight) * 100)) %", part: part(v.weight, v.maxWeight), couleur: or)
                }
            }
            VStack(alignment: .trailing, spacing: 12) {
                HStack(spacing: 6) {
                    BoutonAvis(modele: modele)
                    Bouton(image: "backpack.fill", aide: "Voir l'inventaire : équipement, consommables et ressources") {
                        modele.inventairePorte = false
                        modele.page = modele.page == .inventaire ? .tableau : .inventaire
                    }
                    Bouton(image: "chart.bar.xaxis", aide: "Voir toutes les caractéristiques du personnage") { modele.page = modele.page == .caracteristiques ? .tableau : .caracteristiques }
                    Bouton(image: "gearshape.fill", aide: "Réglages du bot") { modele.page = modele.page == .reglages ? .tableau : .reglages }
                    Bouton(image: "pip.enter", aide: "Passer en mini-barre, toujours visible") { modele.mini = true }
                }
                BoutonKamas(modele: modele)
            }
            .frame(minWidth: 140, idealWidth: 150, alignment: .trailing)
        }
    }
}

struct BoutonKamas: View {
    @ObservedObject var modele: Modele
    @State private var dessus = false
    var body: some View {
        Button { modele.page = modele.page == .kamas ? .tableau : .kamas } label: {
            VStack(alignment: .trailing, spacing: 1) {
                Text(nombre(modele.vue.kamas)).font(.system(size: 19, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(or).lineLimit(1).minimumScaleFactor(0.6)
                HStack(spacing: 4) {
                    Text("kamas")
                    Image(systemName: "chart.bar.fill").font(.system(size: 9))
                }
                .font(.system(size: 11)).foregroundStyle(dessus ? encre : douce)
            }
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(or.opacity(dessus || modele.page == .kamas ? 0.14 : 0), in: RoundedRectangle(cornerRadius: 10))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).onHover { dessus = $0 }
        .help("Voir ce qui rapporte et coûte des kamas").accessibilityLabel("\(nombre(modele.vue.kamas)) kamas, voir le suivi")
        .padding(.trailing, -8)
    }
}

struct LigneEtape: View {
    var etape: Etape
    var derniere: Bool
    var couleur: Color
    var ressources = false
    var raisonnement = false
    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            VStack(spacing: 2) {
                Vignette(image: Images.objet(etape.icon) ?? Images.metier(etape.job), genre: etape.kind, taille: 34)
                if !derniere { Capsule().fill(.white.opacity(0.16)).frame(width: 2, height: 8) }
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(etape.title).font(.system(size: 13, weight: derniere ? .bold : .medium)).foregroundStyle(derniere ? encre : encre.opacity(0.82)).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 4)
                    if let a = etape.have, let b = etape.need {
                        Text("\(nombre(a)) / \(nombre(b))").font(.system(size: 12, weight: .semibold, design: .rounded)).monospacedDigit().foregroundStyle(derniere ? encre : douce).fixedSize()
                    }
                }
                if let a = etape.have, let b = etape.need { Barre(part: part(a, b), couleur: derniere ? couleur : .white.opacity(0.45), hauteur: 5) }
                if let but = etape.purpose, !but.isEmpty {
                    Text(but).font(.system(size: 12, weight: .semibold)).foregroundStyle(douce)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let d = etape.detail { Text(d).font(.system(size: 11)).foregroundStyle(douce).fixedSize(horizontal: false, vertical: true).help(d) }
                if raisonnement, let c = etape.chain, !c.isEmpty { Raisonnement(maillons: c, couleur: derniere ? couleur : .white.opacity(0.6)) }
                if ressources, let r = etape.parts, !r.isEmpty { GrilleRessources(ressources: r, couleur: derniere ? couleur : .white.opacity(0.45)) }
            }
            .frame(minHeight: 34)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

// Les ressources qui manquent à une fabrication, sur une ligne : image, compte
// et petite barre. Celles qui sont complètes tiennent dans une pastille.
struct GrilleRessources: View {
    var ressources: [Ressource]
    var couleur: Color
    var body: some View {
        let manque = ressources.filter { $0.have < $0.need }
        let faites = ressources.filter { $0.have >= $0.need }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 105), spacing: 6)], alignment: .leading, spacing: 6) {
            ForEach(Array(manque.enumerated()), id: \.offset) { _, r in
                HStack(spacing: 5) {
                    Vignette(image: Images.objet(r.icon), genre: "recherche", taille: 22)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(nombre(r.have))/\(nombre(r.need))").font(.system(size: 10.5, weight: .semibold, design: .rounded)).monospacedDigit()
                            .foregroundStyle(encre).lineLimit(1)
                        Barre(part: part(r.have, r.need), couleur: couleur, hauteur: 3)
                    }
                }
                .padding(.horizontal, 5).padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 8))
                .help("\(r.name) : \(nombre(r.have)) / \(nombre(r.need))")
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(r.name), \(nombre(r.have)) sur \(nombre(r.need))")
            }
            if !faites.isEmpty {
                pastille("✓ \(faites.count)", couleur: .green, aide: "Complètes : " + faites.map(\.name).joined(separator: ", "))
            }
        }
        .padding(.top, 2)
    }

    private func pastille(_ texte: String, couleur: Color, aide: String) -> some View {
        Text(texte).font(.system(size: 11, weight: .semibold, design: .rounded)).foregroundStyle(couleur)
            .padding(.horizontal, 7).frame(height: 30)
            .background(.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 8))
            .help(aide)
    }
}

// Le schéma de pensée du bot pour une ressource : chaque moyen qui bloque, et
// pourquoi, jusqu'à celui qu'il a retenu.
struct Raisonnement: View {
    var maillons: [Maillon]
    var couleur: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(maillons.enumerated()), id: \.offset) { i, m in
                HStack(alignment: .top, spacing: 6) {
                    Image(systemName: m.ok ? "arrow.right.circle.fill" : "xmark.circle.fill")
                        .font(.system(size: 10, weight: .bold)).foregroundStyle(m.ok ? couleur : Color(red: 1, green: 0.42, blue: 0.42))
                        .frame(width: 12)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("\(i + 1). \(m.way)").font(.system(size: 11, weight: m.ok ? .semibold : .medium))
                            .foregroundStyle(m.ok ? encre : encre.opacity(0.6)).strikethrough(!m.ok, color: .white.opacity(0.35))
                        if let why = m.why { Text(why).font(.system(size: 10.5)).foregroundStyle(douce) }
                        else if m.ok { Text("en cours").font(.system(size: 10.5, weight: .medium)).foregroundStyle(couleur) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .help(m.ok ? "\(m.way) : moyen retenu" : "\(m.way) : bloqué, \(m.why ?? "sans raison connue")")
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 8).padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 8))
        .padding(.top, 2)
    }
}

struct ActionsAchat: View {
    @ObservedObject var modele: Modele
    @State private var achatLocal: Bool?
    @State private var achatLocalDepuis = Date.distantPast
    @State private var dessusAchat = false
    @State private var craftLocal: Bool?
    @State private var craftLocalDepuis = Date.distantPast
    @State private var dessusCraft = false
    var body: some View {
        let v = modele.vue
        let enJeu = modele.etat == .enJeu
        let etapes = v.goal ?? []
        let achatEnCours = v.buyRequestPhase == "buying"
        let achatDemande = (Date().timeIntervalSince(achatLocalDepuis) < 5 ? achatLocal : nil)
            ?? (v.buyRequestedItem != nil && !achatEnCours)
        let craftDemande = (Date().timeIntervalSince(craftLocalDepuis) < 5 ? craftLocal : nil)
            ?? (v.buyRequestedCraft != nil && !achatEnCours)
        let ressourceVisible = etapes.contains { ($0.kind == "recherche" || $0.kind == "donjon") && $0.item != nil && $0.need != nil && $0.harvestable != true }
        let craftVisible = etapes.contains { ($0.kind == "equipement" || $0.kind == "fabrication") && $0.item != nil && ($0.parts ?? []).contains(where: { $0.have < $0.need }) }
        Group {
            if enJeu && (ressourceVisible || achatDemande || craftVisible || craftDemande || achatEnCours) {
                  DispositionActions {
                   if ressourceVisible || achatDemande && v.buyRequestedItem != nil {
                    Button {
                        if achatDemande {
                            achatLocal = false
                            achatLocalDepuis = Date()
                            modele.pilote.annulerAchatRessource()
                        } else if !achatEnCours {
                            achatLocal = true
                            achatLocalDepuis = Date()
                            craftLocal = nil
                            modele.pilote.acheterRessource()
                        }
                    } label: {
                        Label(achatEnCours && v.buyRequestedItem != nil ? "Achat en cours" : achatDemande ? (dessusAchat ? "Annuler" : "Achat demandé") : "Acheter le reste",
                              systemImage: achatEnCours && v.buyRequestedItem != nil ? "cart.fill" : achatDemande ? (dessusAchat ? "xmark" : "checkmark.circle.fill") : "cart.fill")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(fond)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(achatDemande && dessusAchat ? Color.red : Color.orange, in: Capsule())
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .onHover { dessusAchat = $0 }
                    .disabled(modele.pilote.occupe || achatEnCours)
                    .opacity(achatEnCours ? 0.6 : 1)
                    .help(achatEnCours ? "La transaction a commencé" : achatDemande ? "Annuler l'achat demandé et reprendre la recherche" : "Arrêter cette recherche et acheter tous les exemplaires encore manquants")
                   }
                   if craftVisible || craftDemande && v.buyRequestedCraft != nil {
                    Button {
                        if craftDemande {
                            craftLocal = false
                            craftLocalDepuis = Date()
                            modele.pilote.annulerAchatRessource()
                        } else if !achatEnCours {
                            craftLocal = true
                            craftLocalDepuis = Date()
                            achatLocal = nil
                            modele.pilote.acheterRessourcesCraft()
                        }
                    } label: {
                        Label(achatEnCours && v.buyRequestedCraft != nil ? "Achat en cours" : craftDemande ? (dessusCraft ? "Annuler" : "Achat du craft demandé") : "Acheter pour le craft",
                              systemImage: craftDemande ? (dessusCraft ? "xmark" : "checkmark.circle.fill") : "cart.badge.plus")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(fond)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(craftDemande && dessusCraft ? Color.red : Color.blue, in: Capsule())
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .onHover { dessusCraft = $0 }
                    .disabled(modele.pilote.occupe || achatEnCours)
                    .opacity(achatEnCours ? 0.6 : 1)
                    .help(craftDemande ? "Annuler l'achat de toutes les ressources" : "Acheter les ressources manquantes de la fabrication. Les ressources récoltables restent à récolter.")
                   }
                  }
                }
        }
        .onChange(of: v.buyRequestedItem) { _, _ in achatLocal = nil }
        .onChange(of: v.buyRequestedCraft) { _, _ in craftLocal = nil }
        .onChange(of: modele.pilote.message) { _, message in if message?.erreur == true { achatLocal = nil; craftLocal = nil } }
    }
}

let tailleTableau = NSSize(width: 1180, height: 894)
let tailleMini = NSSize(width: 445, height: 90)

struct Tableau: View {
    @ObservedObject var modele: Modele
    var body: some View {
        GeometryReader { cadre in
            let marge: CGFloat = cadre.size.width < 950 ? 14 : 22
            let espace: CGFloat = cadre.size.width < 950 ? 10 : 14
            VStack(spacing: espace) {
                BarrePilotage(pilote: modele.pilote)
                Entete(modele: modele)
                Group {
                    switch modele.page {
                    case .tableau: Dashboard(modele: modele)
                    case .kamas: PageKamas(modele: modele)
                    case .reglages: PageReglages(modele: modele)
                    case .notifications: PageAvis(modele: modele)
                    case .progres(let metier): PageProgres(modele: modele, metier: metier)
                    case .inventaire: PageInventaire(modele: modele)
                    case .caracteristiques: PageCaracteristiques(modele: modele)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(.horizontal, marge)
            .padding(.top, 30)
            .padding(.bottom, marge)
            .frame(maxWidth: 1540)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(LinearGradient(colors: [fondHaut, fond], startPoint: .top, endPoint: .bottom))
    }
}

struct Mini: View {
    @ObservedObject var modele: Modele
    @State private var dessus = false
    var body: some View {
        let v = modele.vue
        let enJeu = modele.etat == .enJeu
        let etape = v.goal?.last { $0.need != nil }
        HStack(spacing: 12) {
            Portrait(vue: v, taille: 50).overlay(alignment: .bottomTrailing) {
                Text(v.level.map(String.init) ?? "–").font(.system(size: 10, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(encre)
                    .padding(.horizontal, 5).padding(.vertical, 1).background(fond, in: Capsule())
            }
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 7) {
                    Circle().fill(modele.etat.couleur).frame(width: 7, height: 7).help(modele.etat.texte)
                    VStack(alignment: .leading, spacing: 2) {
                        let activite = enJeu ? (v.doing ?? "En attente") : modele.etat.texte
                        Text(activite).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre).lineLimit(2).help(activite)
                        Text(positionPersonnage(v)).font(.system(size: 10)).foregroundStyle(douce).lineLimit(1).help(positionPersonnage(v))
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                if enJeu, let e = etape, let a = e.have, let b = e.need {
                    HStack(spacing: 6) {
                        Text(e.title).lineLimit(1)
                        Spacer(minLength: 4)
                        Text("\(nombre(a)) / \(nombre(b))").monospacedDigit().fixedSize()
                    }
                    .font(.system(size: 11)).foregroundStyle(douce)
                    Barre(part: part(a, b), couleur: couleurElement(v.element), hauteur: 4)
                }
            }
            if modele.avisNonVus > 0 {
                Button { modele.page = .notifications; modele.mini = false } label: {
                    Label("\(modele.avisNonVus)", systemImage: "bell.badge.fill").font(.system(size: 11, weight: .bold)).foregroundStyle(fond)
                        .padding(.horizontal, 7).padding(.vertical, 3).background(Color.orange, in: Capsule()).fixedSize()
                }
                .buttonStyle(.plain).help("Nouvelles notifications : ce que le bot n'arrive pas à faire")
            }
            Bouton(image: "arrow.up.left.and.arrow.down.right", aide: "Ouvrir le tableau de bord") { modele.mini = false }
        }
        .padding(.horizontal, 13)
        .frame(width: tailleMini.width, height: tailleMini.height)
        .background(LinearGradient(colors: [fondHaut, fond], startPoint: .top, endPoint: .bottom))
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { modele.mini = false }
        .help("Double-clic : ouvrir le tableau de bord")
    }
}

struct Fenetre: View {
    @ObservedObject var modele: Modele
    var body: some View {
        Group { if modele.mini { Mini(modele: modele) } else { Tableau(modele: modele) } }
            .environment(\.locale, Locale(identifier: "fr_FR"))
            .environment(\.colorScheme, .dark)
    }
}

// MARK: - Fenêtre et barre des menus

final class Panneau: NSWindow {
    var surEchap: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    override func cancelOperation(_ sender: Any?) { surEchap?() }
}

@MainActor final class Application: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let modele = Modele()
    var panneau: Panneau!
    var place = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        AlertesMac.partagees.preparer()
        // Une fenêtre normale, avec ses boutons rouge, jaune et vert.
        panneau = Panneau(contentRect: NSRect(origin: .zero, size: tailleTableau), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        panneau.title = "Suivi du bot"
        panneau.titleVisibility = .hidden
        panneau.titlebarAppearsTransparent = true
        panneau.appearance = NSAppearance(named: .darkAqua)
        panneau.isMovableByWindowBackground = true
        panneau.isReleasedWhenClosed = false
        panneau.tabbingMode = .disallowed
        panneau.delegate = self
        panneau.surEchap = { [weak self] in
            guard let self, !modele.mini else { return }
            if modele.page == .tableau { panneau.orderOut(nil) } else { modele.page = .tableau }
        }
        let hote = NSHostingView(rootView: Fenetre(modele: modele).ignoresSafeArea())
        hote.sizingOptions = []
        panneau.contentView = hote

        Pilote.retirerAncienneTache()
        menuPrincipal()
        // Comme « caffeinate -d » : le Mac et l'écran restent éveillés tant que
        // l'app est ouverte. -w arrête caffeinate quand l'app se ferme.
        let cafe = Process()
        cafe.executableURL = URL(fileURLWithPath: "/usr/bin/caffeinate")
        cafe.arguments = ["-d", "-w", String(ProcessInfo.processInfo.processIdentifier)]
        try? cafe.run()
        // L'app garde la sauvegarde : elle s'ouvre avec la session, une fois pour toutes.
        if !UserDefaults.standard.bool(forKey: "connexionProposee") {
            UserDefaults.standard.set(true, forKey: "connexionProposee")
            if !modele.pilote.aLaConnexion { modele.pilote.basculerConnexion() }
        }
        Task { await modele.pilote.sauvegarder() }

        modele.surChangement = { [weak self] in self?.appliquer() }
        modele.surMasquer = { [weak self] in self?.panneau.orderOut(nil) }
        appliquer()
        montrer()
        Task { await modele.suivre() }
        if ProcessInfo.processInfo.environment["SUIVI_ESSAI_FENETRE"] == "1" { essaiFenetre() }
    }

    // « Mode bot », alors que l'app tourne déjà : la fenêtre revient.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        montrer()
        return false
    }

    private func montrer() {
        if panneau.isMiniaturized { panneau.deminiaturize(nil) }
        panneau.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // Vérifie les boutons de la fenêtre, puis quitte : SUIVI_ESSAI_FENETRE=1
    private func essaiFenetre() {
        func dire(_ t: String) { print(t, "| cadre", panneau.frame.size, "| plein écran", panneau.styleMask.contains(.fullScreen), "| boutons", [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].map { b in panneau.standardWindowButton(b).map { !$0.isHidden && $0.isEnabled } ?? false }, "| niveau", panneau.level.rawValue); fflush(stdout) }
        Task {
            try? await Task.sleep(nanoseconds: 1_500_000_000); dire("tableau")
            panneau.toggleFullScreen(nil); try? await Task.sleep(nanoseconds: 2_500_000_000); dire("plein écran")
            panneau.toggleFullScreen(nil); try? await Task.sleep(nanoseconds: 2_500_000_000); dire("retour")
            panneau.miniaturize(nil); try? await Task.sleep(nanoseconds: 1_500_000_000); print("réduite :", panneau.isMiniaturized)
            montrer(); try? await Task.sleep(nanoseconds: 1_500_000_000); print("revenue :", !panneau.isMiniaturized && panneau.isVisible)
            modele.mini = true; try? await Task.sleep(nanoseconds: 800_000_000); dire("mini")
            modele.mini = false; try? await Task.sleep(nanoseconds: 800_000_000); dire("tableau de nouveau")
            panneau.performClose(nil); try? await Task.sleep(nanoseconds: 800_000_000); print("fermée, app toujours là :", !panneau.isVisible)
            exit(0)
        }
    }

    // Chaque mode garde sa place : le tableau comme une fenêtre normale, la
    // mini-barre au-dessus de tout, même d'une app en plein écran.
    private func appliquer() {
        place = false
        let memorisee = NSSizeFromString(UserDefaults.standard.string(forKey: "tailleTableau") ?? "")
        let taille = modele.mini ? tailleMini : (memorisee.width >= 760 && memorisee.height >= 620 ? memorisee : tailleTableau)
        if panneau.styleMask.contains(.fullScreen) && modele.mini { panneau.toggleFullScreen(nil) }
        panneau.level = modele.mini ? .floating : .normal
        panneau.collectionBehavior = modele.mini ? [.canJoinAllSpaces, .fullScreenAuxiliary] : [.fullScreenPrimary]
        // La mini-barre n'a pas de boutons : elle reste au-dessus de tout.
        for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { panneau.standardWindowButton(b)?.isHidden = modele.mini }
        panneau.contentMinSize = modele.mini ? tailleMini : NSSize(width: 760, height: 620)
        panneau.contentMaxSize = modele.mini ? taille : NSSize(width: 100_000, height: 100_000)
        let zone = (panneau.screen ?? NSScreen.main)?.visibleFrame ?? .zero
        var origine = modele.mini ? NSPoint(x: zone.maxX - taille.width - 16, y: zone.maxY - taille.height - 12)
            : NSPoint(x: zone.midX - taille.width / 2, y: zone.midY - taille.height / 2)
        if let garde = UserDefaults.standard.string(forKey: cle) {
            let p = NSPointFromString(garde)
            if NSScreen.screens.contains(where: { $0.visibleFrame.contains(NSRect(origin: p, size: taille)) }) { origine = p }
        }
        panneau.setFrame(NSRect(origin: origine, size: taille), display: true, animate: false)
        place = true
    }

    private var cle: String { modele.mini ? "placeMini" : "placeTableau" }

    func windowDidMove(_ notification: Notification) {
        if place, panneau.isVisible { UserDefaults.standard.set(NSStringFromPoint(panneau.frame.origin), forKey: cle) }
    }

    func windowDidResize(_ notification: Notification) {
        if place, !modele.mini, panneau.isVisible, !panneau.styleMask.contains(.fullScreen) {
            UserDefaults.standard.set(NSStringFromSize(panneau.frame.size), forKey: "tailleTableau")
        }
    }

    @objc private func tableau() { modele.mini = false; montrer() }
    @objc private func mini() { modele.mini = true; montrer() }
    @objc private func pageWeb() { modele.pilote.ouvrirPageWeb() }
    @objc private func lancerAsterobot() { modele.pilote.lancerAsterobot() }
    @objc private func lancerBot() { modele.pilote.lancerBot() }
    @objc private func arreterBot() { modele.pilote.arreterBot() }
    @objc private func passerMitm() { modele.pilote.passerMitm() }
    @objc private func connexion() { modele.pilote.basculerConnexion() }
    @objc private func mettreAJour() { confirmerMaj(modele.pilote) }
    @objc private func verifierMaj() { modele.pilote.verifierMaj() }
    @objc private func quitterAsterobot() {
        let alerte = NSAlert()
        alerte.messageText = "Quitter Asterobot ?"
        alerte.informativeText = "Le script s'arrête après le combat en cours, le personnage se déconnecte et sa mémoire est sauvegardée. Ensuite Asterobot se ferme."
        alerte.addButton(withTitle: "Quitter Asterobot")
        alerte.addButton(withTitle: "Annuler")
        NSApp.activate(ignoringOtherApps: true)
        if alerte.runModal() == .alertFirstButtonReturn { modele.pilote.quitterAsterobot() }
    }
    @objc private func quitter() { NSApp.terminate(nil) }

    // Asterobot continue sans l'app, mais plus rien ne sauvegarde sa mémoire.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard modele.pilote.ouvert else { return .terminateNow }
        let alerte = NSAlert()
        alerte.messageText = "Quitter Suivi du bot ?"
        alerte.informativeText = "Asterobot et le bot continuent, mais la mémoire du bot n'est plus sauvegardée et le Mac peut se mettre en veille tant que l'app est fermée."
        alerte.addButton(withTitle: "Quitter")
        alerte.addButton(withTitle: "Annuler")
        NSApp.activate(ignoringOtherApps: true)
        return alerte.runModal() == .alertFirstButtonReturn ? .terminateNow : .terminateCancel
    }

    // Le menu de l'app, maintenant qu'elle est dans le Dock.
    private func menuPrincipal() {
        let barre = NSMenu()
        let racine = NSMenuItem()
        barre.addItem(racine)
        let menu = NSMenu(title: "Suivi du bot")
        menu.addItem(withTitle: "Tableau de bord", action: #selector(tableau), keyEquivalent: "0").target = self
        menu.addItem(withTitle: "Mini-barre", action: #selector(mini), keyEquivalent: "m").target = self
        menu.addItem(.separator())
        let connexion = menu.addItem(withTitle: "Ouvrir à l'ouverture de session", action: #selector(connexion), keyEquivalent: "")
        connexion.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Masquer Suivi du bot", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        menu.addItem(withTitle: "Quitter Suivi du bot", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        racine.submenu = menu
        let fenetre = NSMenu(title: "Fenêtre")
        fenetre.addItem(withTitle: "Réduire", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "")
        fenetre.addItem(withTitle: "Fermer la fenêtre", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let plein = fenetre.addItem(withTitle: "Plein écran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        plein.keyEquivalentModifierMask = [.command, .control]
        let item = NSMenuItem(); item.submenu = fenetre; barre.addItem(item)
        NSApp.windowsMenu = fenetre
        NSApp.mainMenu = barre
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(connexion) { item.state = modele.pilote.aLaConnexion ? .on : .off }
        return true
    }

    // Les actions du bot, au clic droit sur l'icône du Dock.
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        let p = modele.pilote
        func ajouter(_ titre: String, _ action: Selector) { menu.addItem(withTitle: titre, action: p.occupe ? nil : action, keyEquivalent: "").target = self }
        if p.ouvert { ajouter("Ouvrir la page web d'Asterobot", #selector(pageWeb)); ajouter("Quitter Asterobot…", #selector(quitterAsterobot)) }
        else { ajouter("Lancer Asterobot", #selector(lancerAsterobot)) }
        if p.connecte && p.script { ajouter("Arrêter le bot", #selector(arreterBot)) } else { ajouter("Lancer le bot", #selector(lancerBot)) }
        ajouter(p.mitm ? "Mode bot" : "Mode MITM", p.mitm ? #selector(lancerBot) : #selector(passerMitm))
        menu.addItem(.separator())
        if let v = p.majPrete { ajouter("Mettre à jour Asterobot (\(v))…", #selector(mettreAJour)) }
        else { ajouter("Vérifier les mises à jour d'Asterobot", #selector(verifierMaj)) }
        return menu
    }
}

// Aperçu à partir de données d’essai : --apercu donnees.json image.png mini(0-1) [page] [largeurxhauteur] [onglet]
@MainActor func apercu(_ a: [String]) {
    struct Essai: Codable { var vue: Vue; var jobs: [Metier]; var enJeu: Bool?; var mouvements: [Mouvement]?; var avancees: [Mouvement]? }
    guard a.count >= 3, let data = FileManager.default.contents(atPath: a[0]) else { print("options ou fichier absents"); exit(1) }
    let essai: Essai
    do { essai = try JSONDecoder().decode(Essai.self, from: data) } catch { print("données illisibles : \(error)"); exit(1) }
    let modele = Modele()
    modele.essai = true
    modele.vue = essai.vue
    modele.metiers = essai.jobs.sorted { ($0.level, $0.experience) > ($1.level, $1.experience) }
    modele.etat = essai.enJeu == false ? .horsLigne : .enJeu
    modele.mini = a[2] == "1"
    modele.page = a.count > 3 ? (a[3] == "tableau" ? .tableau : a[3] == "kamas" ? .kamas : a[3] == "notifications" ? .notifications
        : a[3] == "inventaire" ? .inventaire : a[3] == "caracteristiques" ? .caracteristiques
        : a[3].hasPrefix("progres") ? .progres(Int(a[3].dropFirst("progres".count).drop { $0 == ":" })) : .reglages) : .tableau
    if a.count > 5 { modele.ongletPersonnage = a[5] }
    modele.journalCombats = a.count > 6 && a[6] == "combats"
    if essai.enJeu != false {
        modele.pilote.noter(["networkState": "connected", "behaviorRunning": true], ouvert: true)
    }
    modele.avancees = (essai.avancees ?? []).sorted { $0.date > $1.date }
    modele.avis = (essai.vue.notices ?? []).sorted { $0.last > $1.last }
    modele.mouvements = (essai.mouvements ?? []).sorted { $0.date > $1.date }
    if let f = ProcessInfo.processInfo.environment["SUIVI_REGLAGES"], let d = FileManager.default.contents(atPath: f) { modele.reglages = Reglage.lire(d) ?? [] }
    if ProcessInfo.processInfo.environment["SUIVI_FARM"] == "1" { modele.changer("modeKamas", .oui(true)) }
    let dimensions = a.count > 4 ? a[4].split(separator: "x").compactMap { Double($0) } : []
    let taille = modele.mini ? tailleMini : dimensions.count == 2
        ? NSSize(width: dimensions[0], height: dimensions[1]) : tailleTableau
    let fenetre = NSWindow(contentRect: NSRect(origin: NSPoint(x: -5000, y: -5000), size: taille), styleMask: [.borderless], backing: .buffered, defer: false)
    fenetre.appearance = NSAppearance(named: .darkAqua)
    let afficheModes = a.count > 3 && a[3] == "modes"
    let contenu = afficheModes ? AnyView(SelecteurModes(modele: modele)) : AnyView(Fenetre(modele: modele))
    let hote = NSHostingView(rootView: contenu)
    hote.sizingOptions = []
    fenetre.contentView = hote
    fenetre.setContentSize(taille)
    fenetre.orderFrontRegardless()
    RunLoop.main.run(until: Date().addingTimeInterval(1.5))
    guard let image = hote.bitmapImageRepForCachingDisplay(in: hote.bounds) else { exit(1) }
    hote.cacheDisplay(in: hote.bounds, to: image)
    try? image.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: a[1]))
    exit(0)
}

// Lit plusieurs fois une adresse d'essai et dit ce qui serait affiché : --lecture adresse nombre
@MainActor func lecture(_ a: [String]) async {
    let modele = Modele()
    modele.essai = true
    modele.api = a[0]
    for _ in 0..<(Int(a[1]) ?? 1) {
        await modele.actualiser()
        let v = modele.vue
        print("\(v.name ?? "personne"), niveau \(v.level ?? 0), \(modele.etat.texte), femme \(v.female == true), \(v.history?.count ?? 0) action(s), \(modele.metiers.count) métier(s)")
    }
    exit(0)
}

// Change des réglages à une adresse d'essai : --essai-reglages adresse
@MainActor func essaiReglages(_ adresse: String) async {
    let modele = Modele()
    modele.api = adresse
    func etat(_ titre: String) {
        let v = Dictionary(modele.reglages.map { ($0.id, $0.valeur) }, uniquingKeysWith: { a, _ in a })
        print("\(titre) | farm \(modele.farmKamas) | monstres \(v["maxMonstres"] ?? .autre) | zones \(v["zonesExclues"] ?? .autre) | erreur \(modele.erreurReglage ?? "aucune") | enregistré \(modele.enregistre)")
    }
    func attendre() async { while modele.envois > 0 { try? await Task.sleep(nanoseconds: 20_000_000) }; try? await Task.sleep(nanoseconds: 300_000_000) }
    await modele.actualiser(); etat("au départ")
    modele.changer("modeKamas", .oui(true)); modele.changer("maxMonstres", .nombre(5)); modele.changer("maxMonstres", .nombre(6)); etat("tout de suite")
    await attendre(); etat("après l'envoi")
    modele.changer("maxMonstres", .nombre(99)); await attendre(); etat("valeur refusée")
    modele.changer("zonesExclues", .liste([95, 98])); await attendre(); etat("liste")
    let lecture = Task { await modele.actualiser() }
    try? await Task.sleep(nanoseconds: 150_000_000)
    modele.changer("modeKamas", .oui(false)); await lecture.value; etat("lecture lente pendant l'envoi")
    await attendre(); etat("à la fin")
    exit(0)
}

// Les noms du vrai Asterobot, en lecture seule : --essai-noms
@MainActor func essaiNoms() async {
    let modele = Modele()
    modele.essai = true
    await modele.actualiser()
    print("recherche :", await modele.chercher("sub_areas", "cimeti").prefix(3), await modele.chercher("dungeons", "kardorim").prefix(2), await modele.chercher("items", "couteau de chasse").prefix(1))
    print("noms :", await modele.noms("items", [1934]), await modele.noms("sub_areas", [95]), "|", modele.reglages.count, "réglages, champs non gérés :", modele.reglages.filter { !$0.simple }.map(\.id))
    exit(0)
}

// Un passage de sauvegarde vers une adresse d'essai : --essai-sauvegarde adresse dossier
func essaiSauvegarde(_ a: [String]) async {
    let s = Sauvegarde(api: a[0], dossier: a[1])
    print("passage :", await s.passage())
    exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
if CommandLine.arguments.dropFirst().first == "--apercu" {
    MainActor.assumeIsolated { apercu(Array(CommandLine.arguments.dropFirst(2))) }
} else if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--essai-reglages" {
    Task { await essaiReglages(CommandLine.arguments[2]) }
    RunLoop.main.run()
} else if CommandLine.arguments.count == 2, CommandLine.arguments[1] == "--essai-noms" {
    Task { await essaiNoms() }
    RunLoop.main.run()
} else if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--essai-sauvegarde" {
    Task { await essaiSauvegarde(Array(CommandLine.arguments.dropFirst(2))) }
    RunLoop.main.run()
} else if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--lecture" {
    Task { await lecture(Array(CommandLine.arguments.dropFirst(2))) }
    RunLoop.main.run()
} else {
    // Une vraie app : dans le Dock, avec son menu.
    app.setActivationPolicy(.regular)
    let delegue = MainActor.assumeIsolated { Application() }
    app.delegate = delegue
    withExtendedLifetime(delegue) { app.run() }
}
