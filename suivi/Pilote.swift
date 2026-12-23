// Le pilotage : lancer et quitter Asterobot, lancer et arrêter le bot, passer
// du mode bot au mode MITM. Reprend les sécurités de l'ancien mode.py.
import AppKit
import ServiceManagement
import CryptoKit

struct Probleme: Error { var texte: String; init(_ t: String) { texte = t } }

@MainActor final class Pilote: ObservableObject {
    struct Message: Equatable { var texte: String; var erreur: Bool; var date = Date() }

    @Published private(set) var ouvert = false           // l'API répond
    @Published private(set) var processus = false        // asterobot tourne, même s'il démarre
    @Published private(set) var nom = ""                 // le bot piloté
    @Published private(set) var reseau = ""
    @Published private(set) var script = false
    @Published private(set) var partage = false
    @Published private(set) var travail: String?         // ce qui se fait en ce moment
    @Published var message: Message?
    @Published private(set) var derniereCopie: Date?
    @Published private(set) var majPrete: String?       // version d'Asterobot prête à installer

    var essai = false
    var api = "http://127.0.0.1:8080/api"
    let pageWeb = URL(string: "http://127.0.0.1:8080/")!
    nonisolated static let binaire = ProcessInfo.processInfo.environment["SUIVI_ASTEROBOT"] ?? "/Applications/asterobot"
    nonisolated static let journal = NSHomeDirectory() + "/Library/Logs/Suivi du bot/asterobot.log"
    private let paquet = "progression"
    private let calme = 12           // secondes sans combat avant de déconnecter
    private let patience = 420.0     // secondes au plus pour finir un combat
    lazy var sauvegarde = Sauvegarde(api: api)
    private var vite = Date.distantPast   // passages rapprochés jusqu'à cette heure
    private var surveilleReprise = false
    private var repriseEnAttente = false
    private var prochainEssai = Date.distantPast
    private var delaiReprise = 15.0
    private var debutCoupure = Date.distantPast
    private var coupureConfirmee = false
    private var repriseFichesTentee = false
    private var prochaineVerificationFiches = Date.distantPast
    var nomPrecedent: String? { UserDefaults.standard.string(forKey: "dernierBotActif") }

    var mitm: Bool { partage || reseau == "waitingForClient" }
    var connecte: Bool { reseau == "connected" && !partage }
    var occupe: Bool { travail != nil }

    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 20
        return URLSession(configuration: c)
    }()

    // MARK: État, donné par le modèle à chaque lecture

    func noter(_ bot: [String: Any]?, ouvert: Bool) {
        self.ouvert = ouvert
        if ouvert { processus = true }
        nom = bot?["name"] as? String ?? ""
        reseau = bot?["networkState"] as? String ?? ""
        script = bot?["behaviorRunning"] as? Bool == true
        partage = bot?["sessionShared"] as? Bool == true
        if ouvert && reseau == "connected" && script && !partage && travail == nil {
            if !essai, !nom.isEmpty, nom != nomPrecedent {
                UserDefaults.standard.set(nom, forKey: "dernierBotActif")
            }
            surveilleReprise = true
            repriseEnAttente = false
            delaiReprise = 15
        }
        if ouvert && reseau == "disconnected" && surveilleReprise && !repriseEnAttente && travail == nil {
            repriseEnAttente = true
            debutCoupure = Date().addingTimeInterval(-15)
            coupureConfirmee = false
            prochainEssai = Date().addingTimeInterval(10)
        }
        if !ouvert, travail == nil { processus = Self.pid() != nil }
        if ouvert { controlerMaj() }
    }

    // MARK: Outils

    private func appel(_ methode: String, _ chemin: String, _ corps: Any? = nil) async throws -> Any? {
        guard let url = URL(string: api + chemin) else { throw Probleme("adresse invalide") }
        var demande = URLRequest(url: url)
        demande.httpMethod = methode
        if let corps {
            demande.httpBody = try JSONSerialization.data(withJSONObject: corps)
            demande.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let data: Data, reponse: URLResponse
        do { (data, reponse) = try await session.data(for: demande) } catch { throw Probleme("Asterobot ne répond pas.") }
        let json = data.isEmpty ? nil : try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        let code = (reponse as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            throw Probleme("Asterobot a refusé : " + ((json as? [String: Any])?["message"] as? String ?? "erreur \(code)"))
        }
        return json
    }

    private func chemin(_ fin: String) -> String {
        "/botmanager/" + (nom.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-_."))) ?? nom) + fin
    }

    func acheterRessource() {
        faire("Demande d'achat au bot…") {
            let bot = try await self.etat()
            guard bot["behaviorRunning"] as? Bool == true else { throw Probleme("Le script n'est pas en cours.") }
            _ = try await self.appel("POST", self.chemin("/actions"), ["package": "progression", "action": "acheterRessource"])
            return "Achat demandé : le bot achètera le reste dès qu'il pourra quitter sa carte."
        }
    }

    func acheterRessourcesCraft() {
        faire("Demande d'achat des ressources du craft…") {
            let bot = try await self.etat()
            guard bot["behaviorRunning"] as? Bool == true else { throw Probleme("Le script n'est pas en cours.") }
            _ = try await self.appel("POST", self.chemin("/actions"), ["package": "progression", "action": "acheterRessourcesCraft"])
            return "Achat demandé : le bot achètera toutes les ressources encore manquantes du craft affiché."
        }
    }

    func annulerAchatRessource() {
        faire("Annulation de l'achat demandé…") {
            let bot = try await self.etat()
            guard bot["behaviorRunning"] as? Bool == true else { throw Probleme("Le script n'est pas en cours.") }
            _ = try await self.appel("POST", self.chemin("/actions"), ["package": "progression", "action": "annulerAchatRessource"])
            return "Achat annulé : le bot reprend la recherche de cette ressource."
        }
    }

    private func etat() async throws -> [String: Any] {
        let liste = try await appel("GET", "/botmanager")
        let bots = liste as? [[String: Any]] ?? (liste as? [String: Any])?["bots"] as? [[String: Any]] ?? []
        guard let bot = bots.first(where: { $0["name"] as? String == nom })
            ?? bots.first(where: { $0["name"] as? String == nomPrecedent })
            ?? (bots.count == 1 ? bots[0] : nil) else {
            throw Probleme(bots.isEmpty ? "Il n'y a aucun bot dans Asterobot." : "Plusieurs bots : je ne sais pas lequel piloter.")
        }
        noter(bot, ouvert: true)
        return bot
    }

    private func pause(_ secondes: Double) async { try? await Task.sleep(nanoseconds: UInt64(secondes * 1_000_000_000)) }

    private func attendre(_ voulus: Set<String>, _ secondes: Double) async throws -> [String: Any] {
        let fin = Date().addingTimeInterval(secondes)
        while Date() < fin {
            let b = try await etat()
            let r = b["networkState"] as? String ?? ""
            if voulus.contains(r) { return b }
            if let e = b["connectError"] as? String, !e.isEmpty { throw Probleme("La connexion a échoué : " + e) }
            if r == "awaitingLoginAnswer" { throw Probleme("Asterobot te demande de choisir un serveur : réponds-lui sur sa page web, puis réessaie.") }
            await pause(1)
        }
        throw Probleme("La connexion prend trop de temps. Regarde la console d'Asterobot.")
    }

    nonisolated static func commande(_ outil: String, _ arguments: [String]) -> (Int32, String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: outil)
        p.arguments = arguments
        let sortie = Pipe()
        p.standardOutput = sortie
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return (-1, "") }
        let data = sortie.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(decoding: data, as: UTF8.self))
    }

    nonisolated static func dofusOuvert() -> Bool { commande("/usr/bin/pgrep", ["-f", "Dofus.app/Contents/MacOS"]).0 == 0 }

    // Le processus Asterobot, lancé d'ici ou d'un terminal.
    nonisolated static func pid() -> pid_t? {
        let (code, texte) = commande("/usr/bin/pgrep", ["-x", (binaire as NSString).lastPathComponent])
        return code == 0 ? texte.split(separator: "\n").compactMap { pid_t($0.trimmingCharacters(in: .whitespaces)) }.first : nil
    }

    private func version() async throws -> String {
        let liste = try await appel("GET", "/library/packages")
        let paquets = liste as? [[String: Any]] ?? (liste as? [String: Any])?["packages"] as? [[String: Any]] ?? []
        let versions = paquets.filter { $0["name"] as? String == paquet }.compactMap { $0["version"] as? String }
        guard let v = versions.max(by: { $0.split(separator: ".").map { Int($0) ?? 0 }.lexicographicallyPrecedes($1.split(separator: ".").map { Int($0) ?? 0 }) }) else {
            throw Probleme("Le paquet progression n'est pas installé.")
        }
        return v
    }

    // Une chose à la fois. Le message dit comment ça s'est fini.
    private func faire(_ titre: String, _ travail: @escaping () async throws -> String) {
        guard self.travail == nil, !essai else { return }
        self.travail = titre
        message = nil
        Task {
            do { message = Message(texte: try await travail(), erreur: false) }
            catch let p as Probleme { message = Message(texte: p.texte, erreur: true) }
            catch { message = Message(texte: error.localizedDescription, erreur: true) }
            self.travail = nil
        }
    }

    private func etape(_ texte: String) { travail = texte }

    // Arrête le script et attend la fin du combat, puis déconnecte.
    private func arreterProprement() async throws {
        etape("J'arrête le script, puis j'attends la fin du combat…")
        _ = try await appel("POST", chemin("/behavior/stop"))
        let fin = Date().addingTimeInterval(patience)
        var calmes = 0
        while calmes < calme {
            if Date() > fin { throw Probleme("Le combat ne finit pas : script arrêté, bot toujours connecté. Relance-le avec « Lancer le bot ».") }
            let combat = (try await appel("GET", chemin("/fight")) as? [String: Any])?["playing"] as? Bool == true
            calmes = combat ? 0 : calmes + 1
            await pause(1)
        }
        etape("Déconnexion…")
        _ = try await appel("POST", chemin("/disconnect"))
        _ = try await attendre(["disconnected"], 20)
    }

    private func dansUnDonjon() async -> Bool {
        let entrees = (try? await appel("GET", chemin("/memory")) as? [String: Any])?["entries"] as? [[String: Any]] ?? []
        for e in entrees where (e["key"] as? String ?? "").hasPrefix("progression/inside/") {
            return ((e["value"] as? NSNumber)?.intValue ?? 0) != 0
        }
        return false
    }

    // MARK: Asterobot

    func lancerAsterobot() { faire("Lancement d'Asterobot…") { try await self.demarrer(); return "Asterobot est ouvert." } }

    private func demarrer() async throws {
        if ouvert { return }
        if Self.pid() == nil {
            guard FileManager.default.isExecutableFile(atPath: Self.binaire) else { throw Probleme("Asterobot est introuvable : \(Self.binaire)") }
            let dossier = (Self.journal as NSString).deletingLastPathComponent
            try? FileManager.default.createDirectory(atPath: dossier, withIntermediateDirectories: true)
            if !FileManager.default.fileExists(atPath: Self.journal) { FileManager.default.createFile(atPath: Self.journal, contents: nil) }
            let sortie = try FileHandle(forWritingTo: URL(fileURLWithPath: Self.journal))
            sortie.seekToEndOfFile()
            let p = Process()
            p.executableURL = URL(fileURLWithPath: Self.binaire)
            p.arguments = ["server"]
            p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
            p.standardInput = FileHandle.nullDevice
            p.standardOutput = sortie
            p.standardError = sortie
            do { try p.run() } catch { throw Probleme("Asterobot ne se lance pas : \(error.localizedDescription)") }
            processus = true
        }
        etape("Asterobot démarre…")
        let fin = Date().addingTimeInterval(90)
        while Date() < fin {
            if (try? await appel("GET", "/botmanager")) != nil { ouvert = true; return }
            if Self.pid() == nil { throw Probleme("Asterobot s'est arrêté au démarrage. Son journal : ~/Library/Logs/Suivi du bot/asterobot.log") }
            await pause(1)
        }
        throw Probleme("Asterobot ne répond toujours pas après 90 secondes.")
    }

    // Au démarrage, Asterobot peut avoir lu bots.toml mais sauté la restauration
    // avant que l'autorisation de démarrer des bots soit disponible.
    nonisolated static func restaurationRefusee(_ journal: String) -> Bool {
        guard let dernier = journal.range(of: "Bots restored from config", options: .backwards) else { return false }
        let ligne = journal[dernier.upperBound...].prefix(while: { !$0.isNewline })
        guard ligne.range(of: #"\bcount=0 total=[1-9][0-9]*\b"#, options: .regularExpression) != nil else { return false }
        let avant = journal[..<dernier.lowerBound]
        guard let debut = avant.range(of: "Bot configs loaded", options: .backwards) else { return false }
        return avant[debut.upperBound...].contains("error=\"this installation is not entitled to start bots\"")
    }

    private func verifierFichesAuDemarrage() async {
        guard ouvert, nom.isEmpty, !occupe, !repriseFichesTentee, Date() >= prochaineVerificationFiches else { return }
        prochaineVerificationFiches = Date().addingTimeInterval(15)

        guard let fichier = FileHandle(forReadingAtPath: Self.journal),
              let taille = try? fichier.seekToEnd() else { return }
        defer { try? fichier.close() }
        try? fichier.seek(toOffset: taille > 32_768 ? taille - 32_768 : 0)
        guard let data = try? fichier.read(upToCount: 32_768),
              Self.restaurationRefusee(String(decoding: data, as: UTF8.self)),
              let site = try? await appel("GET", "/website/status") as? [String: Any],
              site["available"] as? Bool == true,
              nom.isEmpty, !occupe, !Self.dofusOuvert() else { return }

        repriseFichesTentee = true
        faire("Récupération des fiches Asterobot…") {
            // Vérifier de nouveau : l'utilisateur a pu ajouter une fiche entre-temps.
            guard let bots = try await self.appel("GET", "/botmanager") as? [[String: Any]], bots.isEmpty else {
                return "Les fiches sont de nouveau disponibles."
            }
            _ = try await self.appel("DELETE", "/runtime")
            let fin = Date().addingTimeInterval(20)
            while Self.pid() != nil, Date() < fin { await self.pause(0.5) }
            guard Self.pid() == nil else { throw Probleme("Asterobot n'a pas terminé son redémarrage.") }
            self.ouvert = false
            try await self.demarrer()
            guard let bots = try await self.appel("GET", "/botmanager") as? [[String: Any]], !bots.isEmpty else {
                throw Probleme("Asterobot refuse toujours de charger les fiches enregistrées. Vérifie l'autorisation de démarrer des bots sur asterobot.net.")
            }
            self.repriseFichesTentee = false
            return "Asterobot a récupéré les fiches enregistrées."
        }
    }

    func quitterAsterobot() {
        surveilleReprise = false
        repriseEnAttente = false
        faire("Fermeture d'Asterobot…") { try await self.fermer(); return "Asterobot est fermé." }
    }

    private func fermer() async throws {
        if self.ouvert {
            let b = try await self.etat()
            if self.partage || Self.dofusOuvert() { throw Probleme("Dofus est ouvert ou la session est relayée : ferme Dofus d'abord.") }
            let r = b["networkState"] as? String ?? ""
            if r == "connected" { try await self.arreterProprement() }
            else if r == "waitingForClient" || r == "loginConnected" { _ = try await self.appel("POST", self.chemin("/disconnect")) }
            else if r != "disconnected" { throw Probleme("Le bot est en train de se connecter. Réessaie dans une minute.") }
            // La mémoire du bot part avec Asterobot : une dernière copie.
            self.etape("Dernière sauvegarde…")
            await self.sauvegarde.passage()
            self.etape("Fermeture d'Asterobot…")
            _ = try? await self.appel("DELETE", "/runtime")
        }
        // Comme Ctrl-C dans le terminal, si l'API n'a pas suffi.
        var fin = Date().addingTimeInterval(20)
        var signaux = [SIGINT, SIGTERM]
        while let pid = Self.pid() {
            if Date() > fin {
                guard !signaux.isEmpty else { throw Probleme("Asterobot ne se ferme pas.") }
                kill(pid, signaux.removeFirst())
                fin = Date().addingTimeInterval(15)
            }
            await self.pause(0.5)
        }
        self.ouvert = false
        self.processus = false
        self.reseau = ""
    }

    func ouvrirPageWeb() { NSWorkspace.shared.open(pageWeb) }

    // MARK: Le bot

    // Après une mise à jour de Dofus, ou sur un nouveau Mac, Asterobot télécharge
    // puis extrait le jeu avant de pouvoir connecter le bot (plusieurs minutes).
    // On attend en montrant où il en est, puis on laisse finir sa connexion.
    private func attendreJeu() async throws -> [String: Any] {
        var b = try await etat()
        let version = b["gameVersion"] as? String ?? ""
        let fin = Date().addingTimeInterval(45 * 60)
        while true {
            let jeux = (try await appel("GET", "/gamemanager") as? [String: Any])?["games"] as? [[String: Any]] ?? []
            let siens = jeux.filter { $0["game"] as? String == "dofus" && (version.isEmpty || $0["version"] as? String == version) }
            if siens.isEmpty || siens.contains(where: { $0["readyForBot"] as? Bool == true }) { break }
            if siens.allSatisfy({ $0["status"] as? String == "failed" }) {
                throw Probleme("Asterobot n'a pas pu télécharger Dofus \(version). Regarde sa page web.")
            }
            let extractions = (try? await appel("GET", "/gamemanager/extractions") as? [String: Any])?["extractions"] as? [[String: Any]] ?? []
            let x = extractions.first { $0["game"] as? String == "dofus" && (version.isEmpty || $0["version"] as? String == version) }
            if x?["status"] as? String == "failed" { throw Probleme("Asterobot n'a pas pu préparer les données de Dofus \(version). Regarde sa page web.") }
            if x?["status"] as? String == "extracting", let f = x?["completed"] as? Int, let t = x?["total"] as? Int, t > 0 {
                etape("Asterobot prépare Dofus \(version) : \(f)/\(t)… (après une mise à jour du jeu)")
            } else {
                etape("Asterobot télécharge Dofus \(version)… (après une mise à jour du jeu)")
            }
            if Date() > fin { throw Probleme("Dofus n'est toujours pas prêt pour le bot après 45 minutes. Regarde la page web d'Asterobot.") }
            await pause(3)
        }
        // Le bot restauré se connectait peut-être tout seul en attendant le jeu.
        let r = b["networkState"] as? String ?? ""
        if !["disconnected", "loginConnected", "connected", "waitingForClient"].contains(r) {
            etape("Le bot finit de se connecter…")
            b = try await attendre(["disconnected", "loginConnected", "connected", "waitingForClient"], 120)
        }
        return b
    }

    func lancerBot() { repriseEnAttente = false; faire("Lancement du bot…") { try await self.jouer() } }

    private func jouer() async throws -> String {
        do {
            try await self.demarrer()
            if Self.dofusOuvert() { throw Probleme("Dofus est ouvert : ferme-le d'abord.") }
            var b = try await self.attendreJeu()
            if b["networkState"] as? String == "connected", !self.partage, self.script { return "Le bot joue déjà." }
            let v = try await self.version()

            // Connecté au compte depuis un moment (Asterobot le fait seul après avoir
            // préparé le jeu), ou en jeu sans y être entré : le ticket du serveur de
            // jeu a pu expirer, et le script attendrait sa réponse pour rien
            // (« protocol wait timed out »). On repart d'une connexion neuve.
            let r0 = b["networkState"] as? String ?? ""
            var perimee = r0 == "loginConnected"
            if r0 == "connected", !self.script { perimee = !(await self.entreEnJeu()) }
            if !self.partage, perimee {
                self.etape("Nouvelle connexion (l'ancienne a pu expirer)…")
                _ = try await self.appel("POST", self.chemin("/disconnect"))
                b = try await self.attendre(["disconnected"], 20)
            }
            if b["networkState"] as? String == "waitingForClient" || self.partage {
                self.etape("Je quitte le mode MITM…")
                _ = try await self.appel("POST", self.chemin("/disconnect"))
                b = try await self.attendre(["disconnected"], 20)
            }
            if b["networkState"] as? String == "disconnected" {
                self.etape("Connexion au compte…")
                _ = try await self.appel("POST", self.chemin("/connect"))
                await self.pause(1)
                b = try await self.attendre(["loginConnected", "connected"], 90)
            }
            if b["networkState"] as? String == "loginConnected" {
                self.etape("Entrée en jeu…")
                _ = try await self.appel("POST", self.chemin("/connect/game"))
                await self.pause(1)
                b = try await self.attendre(["connected"], 60)
            }
            guard b["networkState"] as? String == "connected" else { throw Probleme("Le bot est déjà en train de se connecter. Réessaie dans une minute.") }

            self.etape("Lancement de \(self.paquet) \(v)…")
            let depart = Date()
            _ = try await self.appel("POST", self.chemin("/behavior/play"), ["packageName": self.paquet, "packageVersion": v])
            // Après un redémarrage d'Asterobot, le script attend sa copie.
            self.vite = Date().addingTimeInterval(180)
            await self.pause(5)
            await self.sauvegarde.passage()
            guard try await self.etat()["behaviorRunning"] as? Bool == true else { throw Probleme("Le script ne tourne pas. Regarde la console d'Asterobot.") }
            // Asterobot dit « lancé » même quand le script s'est arrêté sur une
            // erreur : on attend que le personnage soit en jeu, ou l'erreur.
            self.etape("Entrée du personnage en jeu…")
            let fin = Date().addingTimeInterval(180)
            while Date() < fin {
                let lignes = await self.console(depuis: depart)
                if let arret = lignes.last(where: { $0.hasPrefix("\(self.paquet) : arrêt") }) {
                    throw Probleme("Le script s'est arrêté : " + arret.dropFirst("\(self.paquet) : arrêt - ".count))
                }
                if lignes.contains(where: { $0.hasPrefix("base: in the world") }) { return "Le bot joue. N'ouvre pas Dofus avec ce compte." }
                await self.pause(2)
            }
            return "Le script tourne, mais le personnage n'est pas encore en jeu. Regarde la console d'Asterobot."
        }
    }

    // Les messages de la console du bot écrits depuis cette heure.
    private func console(depuis: Date) async -> [String] {
        let r = try? await appel("GET", chemin("/console/system")) as? [String: Any]
        let lignes = r?["lines"] as? [[String: Any]] ?? []
        let lecteur = ISO8601DateFormatter()
        lecteur.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return lignes.compactMap { l in
            guard let m = l["message"] as? String, let t = (l["time"] as? String).flatMap(lecteur.date(from:)), t >= depuis else { return nil }
            return m
        }
    }

    // Le personnage est-il entré en jeu depuis la dernière connexion au serveur de jeu ?
    private func entreEnJeu() async -> Bool {
        let lignes = await console(depuis: .distantPast)
        guard let i = lignes.lastIndex(of: "Connected to game server") else { return false }
        return lignes[i...].contains { $0.hasPrefix("base: in the world") }
    }

    func arreterBot() {
        surveilleReprise = false
        repriseEnAttente = false
        faire("Arrêt du bot…") {
            let b = try await self.etat()
            if self.partage { throw Probleme("Tu joues en mode MITM : ferme Dofus d'abord.") }
            switch b["networkState"] as? String ?? "" {
            case "disconnected": return "Le bot est déjà arrêté."
            case "waitingForClient":
                _ = try await self.appel("POST", self.chemin("/disconnect"))
                _ = try await self.attendre(["disconnected"], 20)
            case "connected": try await self.arreterProprement()
            default: throw Probleme("Le bot est en train de se connecter. Réessaie dans une minute.")
            }
            await self.sauvegarde.passage()
            return "Le bot est arrêté et déconnecté."
        }
    }

    func passerMitm() {
        surveilleReprise = false
        repriseEnAttente = false
        faire("Passage en mode MITM…") {
            try await self.demarrer()
            let b = try await self.attendreJeu()
            if self.partage { return "Tu es déjà connecté en mode MITM." }
            if b["networkState"] as? String == "waitingForClient" { return "Le mode MITM est déjà prêt : tu peux ouvrir Dofus." }
            if Self.dofusOuvert() { throw Probleme("Dofus est ouvert : ferme-le d'abord.") }
            let r = b["networkState"] as? String ?? ""
            if r == "loginConnected" {
                // Connecté au compte mais pas en jeu : on libère la session.
                _ = try await self.appel("POST", self.chemin("/disconnect"))
                _ = try await self.attendre(["disconnected"], 20)
            } else if r != "connected" && r != "disconnected" { throw Probleme("Le bot est en train de se connecter. Réessaie dans une minute.") }
            var note = ""
            if r == "connected" {
                if await self.dansUnDonjon() { note = " Le bot reprendra son donjon dans sa salle au retour en mode bot." }
                try await self.arreterProprement()
            }
            self.etape("Préparation du mode MITM…")
            _ = try await self.appel("POST", self.chemin("/wait"))
            _ = try await self.attendre(["waitingForClient"], 20)
            return "C'est prêt : ouvre Dofus et connecte-toi normalement." + note
        }
    }

    // MARK: Sauvegarde

    // Toutes les 2 minutes, et toutes les 10 secondes juste après un lancement.
    func sauvegarder() async {
        var prochain = Date.distantPast
        while !Task.isCancelled {
            if !essai { await verifierFichesAuDemarrage() }
            if !essai && repriseEnAttente && !occupe && Date() >= prochainEssai && ouvert && reseau == "disconnected" && !partage && !Self.dofusOuvert() {
                let bot = try? await etat()
                let erreur = (bot?["behaviorError"] as? String ?? "").lowercased()
                let recent = await console(depuis: debutCoupure).joined(separator: " ").lowercased()
                coupureConfirmee = coupureConfirmee || erreur.contains("eof") || recent.contains("read frame length") || recent.contains("game session closed") || recent.contains("game connection lost")
                if coupureConfirmee {
                    prochainEssai = Date().addingTimeInterval(delaiReprise)
                    delaiReprise = min(delaiReprise * 2, 300)
                    faire("Reconnexion après déconnexion…") { try await self.jouer() }
                } else {
                    repriseEnAttente = false
                    surveilleReprise = false
                }
            }
            if !essai, Date() >= prochain {
                if await sauvegarde.passage() { derniereCopie = await sauvegarde.derniereCopie() }
                prochain = Date().addingTimeInterval(Date() < vite ? 10 : 120)
            }
            if derniereCopie == nil { derniereCopie = await sauvegarde.derniereCopie() }
            await pause(2)
        }
    }

    // L'ancienne tâche launchd faisait la même chose : elle s'arrête.
    nonisolated static func retirerAncienneTache() {
        let plist = NSHomeDirectory() + "/Library/LaunchAgents/local.asterobot.sauvegarde.plist"
        guard FileManager.default.fileExists(atPath: plist) else { return }
        _ = commande("/bin/launchctl", ["bootout", "gui/\(getuid())/local.asterobot.sauvegarde"])
        try? FileManager.default.removeItem(atPath: plist)
    }

    // MARK: Mise à jour d'Asterobot

    // Asterobot dit lui-même quand une version plus récente est sur asterobot.net.
    // L'app télécharge alors l'archive pour Mac en fond, vérifie sa somme dans
    // checksums.txt et l'extrait ; le bouton n'apparaît que si le binaire diffère
    // de celui installé (la page a déjà publié le même binaire sous un autre numéro).
    nonisolated static let dossierMaj = dossierDonnees + "/mises-a-jour"
    private let pageFichiers = "https://asterobot.net/files/file/1-asterobot/?do=download"
    private var dernierControle = Date.distantPast
    private var controleEnCours = false

    private func noterVerifiee(_ v: String) {
        var vues = UserDefaults.standard.stringArray(forKey: "majIdentiques") ?? []
        if !vues.contains(v) { vues.append(v); UserDefaults.standard.set(vues, forKey: "majIdentiques") }
    }

    private func controlerMaj() {
        guard ouvert, !essai, !controleEnCours, Date().timeIntervalSince(dernierControle) > 30 * 60 else { return }
        controleEnCours = true
        dernierControle = Date()
        Task {
            defer { controleEnCours = false }
            do { majPrete = try await chercherMaj() } catch {
                // Le site peut être indisponible : on réessaiera au prochain contrôle.
                dernierControle = Date().addingTimeInterval(-25 * 60)
            }
        }
    }

    // La version à installer, nil si Asterobot est à jour. Asterobot ne dit pas
    // toujours qu'une version est sortie (0.8.2 le 03/12/2026) : la page de
    // téléchargement fait foi. Le binaire est téléchargé une fois par version et
    // comparé à celui installé.
    private func chercherMaj() async throws -> String? {
        var v = (try? await appel("GET", "/website/update") as? [String: Any]).flatMap { r in
            r["available"] as? Bool == true ? r["version"] as? String : nil
        }
        if let site = try await Self.derniereVersion(depuis: pageFichiers), v.map({ Self.plusRecente(site, que: $0) }) ?? true { v = site }
        guard let v, !v.isEmpty else { return nil }
        if (UserDefaults.standard.stringArray(forKey: "majIdentiques") ?? []).contains(v) { return nil }
        let binaire = try await Self.telecharger(v, depuis: pageFichiers)
        if Self.empreinte(binaire) == Self.empreinte(Self.binaire) { noterVerifiee(v); return nil }
        return v
    }

    nonisolated static func plusRecente(_ a: String, que b: String) -> Bool {
        let n = { (s: String) in s.split(whereSeparator: { !$0.isNumber }).map { Int($0) ?? 0 } }
        return n(b).lexicographicallyPrecedes(n(a))
    }

    // La plus récente des archives pour ce Mac sur la page de téléchargement.
    nonisolated static func derniereVersion(depuis page: String) async throws -> String? {
        guard let url = URL(string: page) else { return nil }
        var d = URLRequest(url: url, timeoutInterval: 30)
        d.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        let (data, _) = try await URLSession(configuration: .ephemeral).data(for: d)
        let html = String(decoding: data, as: UTF8.self)
        #if arch(arm64)
        let motif = try NSRegularExpression(pattern: "Asterobot_([0-9][0-9.]*)_darwin_arm64\\.7z")
        #else
        let motif = try NSRegularExpression(pattern: "Asterobot_([0-9][0-9.]*)_darwin_amd64\\.7z")
        #endif
        let versions = motif.matches(in: html, range: NSRange(html.startIndex..., in: html)).compactMap { m in
            Range(m.range(at: 1), in: html).map { String(html[$0]) }
        }
        return versions.max { plusRecente($1, que: $0) }
    }

    // Le bouton « Mises à jour » : cherche tout de suite, puis propose d'installer.
    func verifierMaj() {
        guard travail == nil, !essai else { return }
        travail = "Recherche d'une mise à jour d'Asterobot…"
        message = nil
        Task {
            do {
                let v = try await chercherMaj()
                dernierControle = Date()
                majPrete = v
                travail = nil
                if v != nil { confirmerMaj(self) }
                else { message = Message(texte: "Asterobot est à jour.", erreur: false) }
            } catch let p as Probleme {
                travail = nil
                message = Message(texte: p.texte, erreur: true)
            } catch {
                travail = nil
                message = Message(texte: "Impossible de vérifier les mises à jour : \(error.localizedDescription)", erreur: true)
            }
        }
    }

    nonisolated static func empreinte(_ chemin: String) -> String? {
        guard let data = FileManager.default.contents(atPath: chemin) else { return nil }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    // Rend le chemin du binaire extrait et vérifié.
    nonisolated static func telecharger(_ version: String, depuis page: String) async throws -> String {
        let dossier = dossierMaj + "/" + version
        let binaire = dossier + "/asterobot"
        if FileManager.default.isExecutableFile(atPath: binaire) { return binaire }
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 60
        c.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0"]
        let session = URLSession(configuration: c)   // garde le cookie de la page pour les liens
        guard let url = URL(string: page) else { throw Probleme("adresse invalide") }
        let (pageData, _) = try await session.data(from: url)
        let html = String(decoding: pageData, as: UTF8.self)
        // Chaque fichier : <span class=''>nom</span></h4> … href='lien'
        let motif = try NSRegularExpression(pattern: "<span\\s+class=''>([^<]+)</span></h4>.*?href='([^']+)'", options: [.dotMatchesLineSeparators])
        var liens: [String: String] = [:]
        for m in motif.matches(in: html, range: NSRange(html.startIndex..., in: html)) {
            guard let n = Range(m.range(at: 1), in: html), let l = Range(m.range(at: 2), in: html) else { continue }
            liens[String(html[n])] = String(html[l]).replacingOccurrences(of: "&amp;", with: "&")
        }
        #if arch(arm64)
        let nom = "Asterobot_\(version)_darwin_arm64.7z"
        #else
        let nom = "Asterobot_\(version)_darwin_amd64.7z"
        #endif
        guard let lienArchive = liens[nom].flatMap(URL.init(string:)), let lienSommes = liens["checksums.txt"].flatMap(URL.init(string:)) else {
            throw Probleme("La page d'Asterobot ne propose pas \(nom).")
        }
        func charger(_ u: URL) async throws -> Data {
            var d = URLRequest(url: u); d.setValue(page, forHTTPHeaderField: "Referer")
            let (data, r) = try await session.data(for: d)
            guard (r as? HTTPURLResponse)?.statusCode == 200 else { throw Probleme("Téléchargement refusé par asterobot.net.") }
            return data
        }
        let sommes = String(decoding: try await charger(lienSommes), as: UTF8.self)
        let archive = try await charger(lienArchive)
        var attendue: String?
        for ligne in sommes.split(separator: "\n") {
            let morceaux: [Substring] = ligne.split(separator: " ")
            if morceaux.count == 2, String(morceaux[1]) == nom { attendue = morceaux[0].lowercased() }
        }
        let calculee = SHA256.hash(data: archive).map { String(format: "%02x", $0) }.joined()
        guard let attendue, attendue == calculee else { throw Probleme("L'archive d'Asterobot \(version) ne correspond pas à sa somme de contrôle.") }

        let temp = dossier + ".tmp"
        try? FileManager.default.removeItem(atPath: temp)
        try FileManager.default.createDirectory(atPath: temp, withIntermediateDirectories: true)
        try archive.write(to: URL(fileURLWithPath: temp + "/" + nom))
        let (code, _) = commande("/usr/bin/bsdtar", ["-xf", temp + "/" + nom, "-C", temp, "asterobot"])
        guard code == 0, FileManager.default.isExecutableFile(atPath: temp + "/asterobot") else { throw Probleme("Impossible d'extraire \(nom).") }
        try? FileManager.default.removeItem(atPath: temp + "/" + nom)
        try? FileManager.default.removeItem(atPath: dossier)
        try FileManager.default.moveItem(atPath: temp, toPath: dossier)
        return binaire
    }

    func mettreAJour() {
        guard let v = majPrete else { return }
        faire("Mise à jour d'Asterobot…") {
            self.etape("Téléchargement d'Asterobot \(v)…")
            let nouveau = try await Self.telecharger(v, depuis: self.pageFichiers)
            let jouait = self.connecte && self.script
            if self.ouvert || Self.pid() != nil {
                self.etape("Fermeture d'Asterobot…")
                try await self.fermer()
            }
            // L'ancien binaire est gardé à côté des mises à jour, pour revenir en arrière.
            let fm = FileManager.default
            let ancien = Self.dossierMaj + "/asterobot-avant-\(v)"
            try? fm.removeItem(atPath: ancien)
            try fm.copyItem(atPath: Self.binaire, toPath: ancien)
            let provisoire = Self.binaire + ".nouveau"
            try? fm.removeItem(atPath: provisoire)
            try fm.copyItem(atPath: nouveau, toPath: provisoire)
            try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: provisoire)
            _ = try fm.replaceItemAt(URL(fileURLWithPath: Self.binaire), withItemAt: URL(fileURLWithPath: provisoire))
            self.etape("Démarrage d'Asterobot \(v)…")
            do { try await self.demarrer() } catch {
                // La nouvelle version ne démarre pas : on remet l'ancienne.
                _ = try? fm.replaceItemAt(URL(fileURLWithPath: Self.binaire), withItemAt: URL(fileURLWithPath: ancien))
                try? fm.copyItem(atPath: Self.binaire, toPath: ancien)
                try? await self.demarrer()
                throw Probleme("Asterobot \(v) ne démarre pas : l'ancienne version est remise.")
            }
            self.majPrete = nil
            self.dernierControle = Date()
            if jouait { _ = try await self.jouer(); return "Asterobot \(v) est installé et le bot a repris." }
            return "Asterobot \(v) est installé."
        }
    }

    // MARK: Ouverture à la connexion

    var aLaConnexion: Bool { SMAppService.mainApp.status == .enabled }

    func basculerConnexion() {
        do {
            if aLaConnexion { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch {
            message = Message(texte: "Ouverture à la connexion : \(error.localizedDescription)", erreur: true)
        }
        objectWillChange.send()
    }
}
