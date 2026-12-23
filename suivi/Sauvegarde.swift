// La sauvegarde de la mémoire du bot, qu'Asterobot oublie quand il redémarre.
// Elle remplace l'ancienne tâche sauvegarde.py : mêmes fichiers, mêmes règles.
// Tout reste sur ce Mac.
import Foundation

// Le dossier des données de l'app : sauvegardes, journal des kamas.
let dossierDonnees = ProcessInfo.processInfo.environment["SUIVI_DONNEES"]
    ?? NSHomeDirectory() + "/Library/Application Support/asterobot-raccourcis"

actor Sauvegarde {
    let api: String
    let racine: String
    let livres: String
    let progres: String
    let combats: String
    private let paquet = "progression", prefixe = "progression/", pret = "progression/session"
    private let recentes = 30, jours = 30, demarrages = 10
    private let fichiers = FileManager.default
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 20
        return URLSession(configuration: c)
    }()
    // Le dernier passage qui a pu lire Asterobot.
    private(set) var dernier: Date?

    init(api: String, dossier: String = dossierDonnees) {
        self.api = api
        racine = ProcessInfo.processInfo.environment["SAUVEGARDE_DOSSIER"] ?? dossier + "/sauvegardes"
        livres = ProcessInfo.processInfo.environment["KAMAS_DOSSIER"] ?? dossier + "/kamas"
        progres = ProcessInfo.processInfo.environment["PROGRES_DOSSIER"] ?? dossier + "/progres"
        combats = dossier + "/combats"
    }

    struct Refus: Error { var code: Int }

    private func appel(_ methode: String, _ chemin: String, _ corps: Any? = nil) async throws -> Any? {
        guard let url = URL(string: api + chemin) else { throw URLError(.badURL) }
        var demande = URLRequest(url: url)
        demande.httpMethod = methode
        if let corps {
            demande.httpBody = try JSONSerialization.data(withJSONObject: corps)
            demande.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, reponse) = try await session.data(for: demande)
        let code = (reponse as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw Refus(code: code) }
        return data.isEmpty ? nil : try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
    }

    // MARK: Journal

    private static func heure(_ format: String, _ date: Date = Date()) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = format
        return f.string(from: date)
    }

    func noter(_ message: String) {
        let chemin = racine + "/journal.txt"
        try? fichiers.createDirectory(atPath: racine, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var lignes = (try? String(contentsOfFile: chemin, encoding: .utf8))?.split(separator: "\n", omittingEmptySubsequences: false).map(String.init) ?? []
        if lignes.last == "" { lignes.removeLast() }
        lignes = Array(lignes.suffix(300))
        // Le même problème à chaque passage n'est écrit qu'une fois.
        if let fin = lignes.last, fin.count >= 20, String(fin.dropFirst(20)) == message { return }
        lignes.append(Self.heure("yyyy-MM-dd HH:mm:ss ") + message)
        try? (lignes.joined(separator: "\n") + "\n").write(toFile: chemin, atomically: true, encoding: .utf8)
    }

    // MARK: Copies

    private func valide(_ copie: Any?) -> [String: Any]? {
        guard let c = copie as? [String: Any], (c["format"] as? NSNumber)?.intValue == 1,
              let entrees = c["entries"] as? [String: Any], !entrees.isEmpty,
              entrees.keys.allSatisfy({ $0.hasPrefix(prefixe) }) else { return nil }
        return c
    }

    private func lire(_ chemin: String) -> [String: Any]? {
        guard let data = fichiers.contents(atPath: chemin) else { return nil }
        return valide(try? JSONSerialization.jsonObject(with: data))
    }

    // Les copies, de la plus récente à la plus ancienne. Une erreur de lecture
    // du dossier arrête le passage : elle ne veut pas dire qu'il n'y a pas de copie.
    private func copies(_ dossier: String) throws -> [String] {
        var estDossier: ObjCBool = false
        guard fichiers.fileExists(atPath: dossier, isDirectory: &estDossier), estDossier.boolValue else { return [] }
        return try fichiers.contentsOfDirectory(atPath: dossier)
            .filter { $0.count == 18 && $0.hasSuffix(".json") && $0.prefix(13).allSatisfy(\.isASCII) && $0.prefix(13).allSatisfy(\.isNumber) }
            .sorted(by: >)
    }

    private func derniere(_ dossier: String) throws -> [String: Any]? {
        for nom in try copies(dossier) {
            if let copie = lire(dossier + "/" + nom) { return copie }
            noter("copie illisible ignorée : " + nom)
        }
        return nil
    }

    // Comme os.replace : la place est prise d'un coup, ou pas du tout.
    private func remplacer(_ source: String, _ cible: String) throws {
        guard rename(source, cible) == 0 else { throw CocoaError(.fileWriteUnknown, userInfo: [NSLocalizedDescriptionKey: String(cString: strerror(errno))]) }
    }

    private static func pareil(_ a: Any?, _ b: Any?) -> Bool {
        switch (a, b) {
        case (nil, nil): return true
        case (nil, is NSNull), (is NSNull, nil): return true
        case let (x?, y?): return NSArray(object: x).isEqual(to: [y])
        default: return false
        }
    }

    private func garder(_ dossier: String, _ entrees: [String: Any], _ demarrage: Any?) throws {
        if let fin = try derniere(dossier), Self.pareil(fin["entries"], entrees), Self.pareil(fin["session"], demarrage) { return }
        try fichiers.createDirectory(atPath: dossier, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let avant = try copies(dossier)
        let maintenant = Int(Date().timeIntervalSince1970 * 1000)
        let marque = max(maintenant, avant.first.flatMap { Int($0.prefix(13)) }.map { $0 + 1 } ?? 0)
        let chemin = dossier + "/" + String(format: "%013lld", Int64(marque)) + ".json"
        let provisoire = chemin + ".tmp"
        let data = try JSONSerialization.data(withJSONObject: ["format": 1, "saved": marque, "session": demarrage ?? NSNull(), "entries": entrees])
        guard fichiers.createFile(atPath: provisoire, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
        let poignee = try FileHandle(forWritingTo: URL(fileURLWithPath: provisoire))
        try poignee.write(contentsOf: data)
        try poignee.synchronize()
        try poignee.close()
        if lire(provisoire) == nil {
            try? fichiers.removeItem(atPath: provisoire)
            throw CocoaError(.fileWriteUnknown, userInfo: [NSLocalizedDescriptionKey: "la copie écrite n'a pas pu être relue"])
        }
        try remplacer(provisoire, chemin)
        try trier(dossier)
    }

    // Garde les dernières copies, la dernière de chaque jour, et la dernière de
    // chaque démarrage d'Asterobot : une progression repartie de zéro n'efface
    // donc pas l'ancienne.
    private func trier(_ dossier: String) throws {
        let noms = try copies(dossier)
        var garde = Set(noms.prefix(recentes)), vus = Set<String>(), sessions: [Any] = []
        for nom in noms {
            let jour = Self.heure("yyyy-MM-dd", Date(timeIntervalSince1970: (Double(nom.prefix(13)) ?? 0) / 1000))
            if !vus.contains(jour), vus.count < jours {
                vus.insert(jour)
                garde.insert(nom)
            }
            if sessions.count < demarrages, let copie = lire(dossier + "/" + nom) {
                let s = copie["session"] ?? NSNull()
                if !sessions.contains(where: { Self.pareil($0, s) }) {
                    sessions.append(s)
                    garde.insert(nom)
                }
            }
        }
        for nom in noms where !garde.contains(nom) { try? fichiers.removeItem(atPath: dossier + "/" + nom) }
    }

    // MARK: Réglages du bot

    // Les réglages de sauvegarde de ce bot, nil si sa version du paquet n'en a pas.
    private func reglages(_ chemin: String) async throws -> [String: Any]? {
        let paquets = (try await appel("GET", chemin + "/parameters") as? [String: Any])?["packages"] as? [[String: Any]] ?? []
        guard let p = paquets.first(where: { $0["name"] as? String == paquet }) else { return nil }
        var lus: [String: Any] = [:]
        for un in p["parameters"] as? [[String: Any]] ?? [] {
            if let nom = un["name"] as? String { lus[nom] = un["value"] ?? NSNull() }
        }
        return lus["sauvegarde"] != nil && lus["sauvegardeAuto"] != nil ? lus : nil
    }

    // Seul ce réglage change : Asterobot garde les autres.
    private func publier(_ chemin: String, _ texte: String) async throws {
        _ = try await appel("PUT", chemin + "/parameters", ["package": paquet, "values": ["sauvegarde": texte]])
    }

    // MARK: Journal des kamas

    // Ajoute au fichier de chaque mois les mouvements nouveaux ou complétés. Un
    // fichier illisible est mis de côté, jamais effacé.
    private func ranger(_ perso: String, _ livre: [String: Any], dans racineLivres: String) throws {
        var mois: [String: [String: Any]] = [:]
        for op in livre["ops"] as? [[String: Any]] ?? [] {
            guard let id = op["id"] as? String, let heure = (op["hour"] as? NSNumber)?.doubleValue else { continue }
            mois[Self.heure("yyyy-MM", Date(timeIntervalSince1970: heure / 1000)), default: [:]][id] = op
        }
        let dossier = racineLivres + "/" + perso
        for (unMois, ops) in mois {
            let chemin = dossier + "/" + unMois + ".json"
            var garde: [String: Any] = [:]
            if fichiers.fileExists(atPath: chemin) {
                if let data = fichiers.contents(atPath: chemin), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let lus = json["ops"] as? [String: Any] {
                    garde = lus
                } else {
                    try fichiers.moveItem(atPath: chemin, toPath: "\(chemin).illisible-\(Int(Date().timeIntervalSince1970))")
                    noter("journal illisible, mis de côté : " + (chemin as NSString).lastPathComponent)
                }
            }
            if ops.allSatisfy({ Self.pareil(garde[$0.key], $0.value) }) { continue }
            garde.merge(ops) { _, nouveau in nouveau }
            try fichiers.createDirectory(atPath: dossier, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let data = try JSONSerialization.data(withJSONObject: ["format": 1, "ops": garde])
            let provisoire = chemin + ".tmp"
            guard fichiers.createFile(atPath: provisoire, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
            let poignee = try FileHandle(forWritingTo: URL(fileURLWithPath: provisoire))
            try poignee.write(contentsOf: data)
            try poignee.synchronize()
            try poignee.close()
            try remplacer(provisoire, chemin)
        }
    }

    // Rien ici ne doit empêcher la sauvegarde de la progression.
    private func rangerTout(_ memoire: [[String: Any]]) {
        let journaux = [("progression-kamas/", livres, "kamas"), ("progression-progres/", progres, "progression"),
                        ("progression-combats/", combats, "combats")]
        for entree in memoire {
            guard let cle = entree["key"] as? String,
                  let (prefixeLivre, dossierLivre, nom) = journaux.first(where: { cle.hasPrefix($0.0) }) else { continue }
            let perso = String(cle.dropFirst(prefixeLivre.count))
            guard !perso.isEmpty, perso.allSatisfy({ $0.isASCII && $0.isNumber }), let livre = entree["value"] as? [String: Any] else { continue }
            do { try ranger(perso, livre, dans: dossierLivre) } catch { noter("journal \(nom) non rangé : \(error.localizedDescription)") }
        }
    }

    // MARK: Passage

    private func un(_ bot: String) async throws {
        let chemin = "/botmanager/" + (bot.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-_."))) ?? bot)
        let nomDossier = String(bot.map { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") ? $0 : "_" })
        let dossier = racine + "/" + nomDossier
        let memoire = (try await appel("GET", chemin + "/memory") as? [String: Any])?["entries"] as? [[String: Any]] ?? []
        rangerTout(memoire)
        var entrees: [String: Any] = [:]
        for e in memoire {
            if let cle = e["key"] as? String, cle.hasPrefix(prefixe) { entrees[cle] = e["value"] ?? NSNull() }
        }
        let marque = entrees.removeValue(forKey: pret)

        if let marque {
            if !entrees.isEmpty { try garder(dossier, entrees, (marque as? [String: Any])?["id"]) }
            if let lus = try await reglages(chemin), let texte = lus["sauvegarde"] as? String, !texte.isEmpty {
                try await publier(chemin, "")
                noter(bot + " : le bot a repris la mémoire, réglage vidé")
            }
            return
        }

        // Sans la marque, la mémoire est incomplète ou d'une ancienne version.
        guard entrees.isEmpty, let lus = try await reglages(chemin), lus["sauvegardeAuto"] as? Bool == true else { return }

        let fin = try derniere(dossier)
        if fin == nil, try !copies(dossier).isEmpty {
            noter(bot + " : AUCUNE copie lisible, rien n'est envoyé au bot")
            return
        }
        let corps: [String: Any] = ["format": 1, "published": Int(Date().timeIntervalSince1970 * 1000), "entries": fin?["entries"] ?? [String: Any]()]
        let texte = String(decoding: try JSONSerialization.data(withJSONObject: corps), as: UTF8.self)
        try await publier(chemin, texte)
        noter(fin != nil ? bot + " : mémoire vide, dernière copie envoyée au bot" : bot + " : mémoire vide et aucune copie")
    }

    // Un passage sur tous les bots. Faux si Asterobot est fermé ou démarre.
    @discardableResult func passage() async -> Bool {
        guard let liste = try? await appel("GET", "/botmanager") else { return false }
        let bots = liste as? [[String: Any]] ?? (liste as? [String: Any])?["bots"] as? [[String: Any]] ?? []
        for etat in bots {
            guard let nom = etat["name"] as? String else { continue }
            do { try await un(nom) }
            catch let refus as Refus { noter("\(nom) : Asterobot a refusé (\(refus.code))") }
            catch { noter("\(nom) : \(error.localizedDescription)") }
        }
        dernier = Date()
        return true
    }

    // La copie la plus récente de chaque bot, pour l'écran.
    func derniereCopie() -> Date? {
        guard let dossiers = try? fichiers.contentsOfDirectory(atPath: racine) else { return nil }
        return dossiers.compactMap { d in (try? copies(racine + "/" + d))?.first.flatMap { Double($0.prefix(13)) } }
            .max().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}
