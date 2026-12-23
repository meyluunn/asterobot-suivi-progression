// Les notifications : ce que le bot n'arrive pas à faire (un donjon pas vaincu,
// une zone hors de portée, un zaap refusé...). Le script les écrit dans la
// mémoire du bot ; l'app les garde sur ce Mac, car cette mémoire se vide quand
// Asterobot redémarre. Une notification effacée revient si le bot rebloque.
import AppKit
import SwiftUI
import UserNotifications

struct Avis: Codable, Hashable, Identifiable {
    var id: String
    var kind: String
    var subject: String
    var reason: String
    var first: Double
    var last: Double
    var count: Int
}

final class CarnetAvis {
    private struct Fichier: Codable { var avis: [Avis] = []; var effaces: [String: Double] = [:] }
    private static let garder = 300
    let dossier = ProcessInfo.processInfo.environment["SUIVI_AVIS"] ?? dossierDonnees + "/notifications"
    private var qui = ""
    private var fichier = Fichier()

    private var chemin: String { "\(dossier)/\(qui).json" }

    private func ouvrir(_ id: String) -> Bool {
        // L'identifiant vient de la mémoire du bot : seulement des chiffres.
        guard !id.isEmpty, id.allSatisfy({ $0.isASCII && $0.isNumber }) else { return false }
        if id != qui {
            qui = id
            fichier = FileManager.default.contents(atPath: chemin).flatMap { try? JSONDecoder().decode(Fichier.self, from: $0) } ?? Fichier()
        }
        return true
    }

    private func ecrire() {
        try? FileManager.default.createDirectory(atPath: dossier, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(fichier) { try? data.write(to: URL(fileURLWithPath: chemin), options: .atomic) }
    }

    // Ajoute ce que le bot vient de dire, et rend tout ce qui reste à voir, le
    // plus récent d'abord.
    func fusionner(_ id: String, _ recus: [Avis]) -> [Avis] {
        guard ouvrir(id) else { return recus.sorted { $0.last > $1.last } }
        var change = false
        for r in recus where r.last > (fichier.effaces[r.id] ?? 0) {
            if let i = fichier.avis.firstIndex(where: { $0.id == r.id }) {
                var a = fichier.avis[i]
                guard r.last > a.last else { continue }
                a.reason = r.reason
                a.last = r.last
                a.count = max(a.count + 1, r.count)
                fichier.avis[i] = a
            } else {
                fichier.avis.append(r)
            }
            change = true
        }
        if change {
            fichier.avis = Array(fichier.avis.sorted { $0.last > $1.last }.prefix(Self.garder))
            ecrire()
        }
        return fichier.avis.sorted { $0.last > $1.last }
    }

    func effacer(_ ids: [String]) -> [Avis] {
        for id in ids { if let a = fichier.avis.first(where: { $0.id == id }) { fichier.effaces[id] = a.last } }
        fichier.avis.removeAll { ids.contains($0.id) }
        ecrire()
        return fichier.avis.sorted { $0.last > $1.last }
    }
}

// Le badge conserve l'historique ; une alerte macOS signale aussi un nouveau
// blocage quand la fenêtre est réduite ou derrière une autre application.
final class AlertesMac: NSObject, UNUserNotificationCenterDelegate {
    static let partagees = AlertesMac()
    private let lancement = Date().timeIntervalSince1970 * 1000
    private var envoyees = UserDefaults.standard.dictionary(forKey: "avisMacEnvoyes") as? [String: Double] ?? [:]

    func preparer() {
        let centre = UNUserNotificationCenter.current()
        centre.delegate = self
        centre.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    func signaler(_ avis: [Avis]) {
        for a in avis where a.last > lancement && a.last > (envoyees[a.id] ?? 0) {
            envoyees[a.id] = a.last
            let contenu = UNMutableNotificationContent()
            contenu.title = "\(titreGenre(a.kind)) : \(a.subject)"
            contenu.body = a.reason
            contenu.sound = .default
            let demande = UNNotificationRequest(identifier: "suivi-\(a.id)-\(Int(a.last))", content: contenu, trigger: nil)
            UNUserNotificationCenter.current().add(demande)
        }
        if envoyees.count > 300 {
            envoyees = Dictionary(envoyees.sorted { $0.value > $1.value }.prefix(300).map { ($0.key, $0.value) }, uniquingKeysWith: { first, _ in first })
        }
        UserDefaults.standard.set(envoyees, forKey: "avisMacEnvoyes")
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}

func titreGenre(_ genre: String) -> String {
    switch genre {
    case "donjon": return "Donjon"
    case "zone": return "Zone"
    case "objet": return "Ressource"
    case "zaap": return "Zaap"
    case "trajet": return "Trajet"
    case "fabrication": return "Fabrication"
    case "achat": return "Achat"
    case "arret": return "Arrêt du script"
    case "astuce": return "Astuce kamas"
    default: return "Blocage"
    }
}

struct BoutonAvis: View {
    @ObservedObject var modele: Modele
    var body: some View {
        let n = modele.avisNonVus
        Bouton(image: n > 0 ? "bell.badge.fill" : "bell.fill", aide: n > 0 ? "\(n) nouvelle\(n > 1 ? "s" : "") notification\(n > 1 ? "s" : "") : ce que le bot n'arrive pas à faire" : "Notifications : ce que le bot n'arrive pas à faire") {
            modele.page = modele.page == .notifications ? .tableau : .notifications
        }
        .overlay(alignment: .topTrailing) {
            if n > 0 {
                Text(n > 99 ? "99+" : "\(n)").font(.system(size: 9, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(fond)
                    .padding(.horizontal, 4).frame(minWidth: 15, minHeight: 15).background(Color.orange, in: Capsule())
                    .offset(x: 5, y: -4).allowsHitTesting(false)
            }
        }
    }
}

struct LigneAvis: View {
    var avis: Avis
    var nouveau: Bool
    var effacer: () -> Void
    @State private var dessus = false
    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            Vignette(image: nil, genre: avis.kind, taille: 34)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    if nouveau { Circle().fill(Color.orange).frame(width: 7, height: 7).accessibilityLabel("Nouveau") }
                    Text(avis.subject).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre).lineLimit(1)
                    Text(titreGenre(avis.kind)).font(.system(size: 10, weight: .semibold)).foregroundStyle(douce)
                        .padding(.horizontal, 6).padding(.vertical, 1).background(.white.opacity(0.08), in: Capsule())
                    Spacer(minLength: 4)
                    Text((avis.count > 1 ? "\(avis.count) fois, " : "") + "il y a \(depuis(avis.last))")
                        .font(.system(size: 11)).foregroundStyle(douce).fixedSize()
                }
                Text(avis.reason).font(.system(size: 12)).foregroundStyle(encre.opacity(0.85)).lineLimit(3).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(action: effacer) { Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(dessus ? encre : douce).frame(width: 22, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.plain).onHover { dessus = $0 }.help("Effacer (elle reviendra si le bot rebloque)").accessibilityLabel("Effacer \(avis.subject)")
        }
        .padding(10)
        .background(.white.opacity(nouveau ? 0.07 : 0.035), in: RoundedRectangle(cornerRadius: 12))
        .help("\(titreGenre(avis.kind)) : \(avis.subject)\n\(avis.reason)\nPremière fois : \(dateAvis(avis.first))\nDernière fois : \(dateAvis(avis.last))")
    }
}

func dateAvis(_ ms: Double) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "fr_FR")
    f.dateFormat = "EEEE d MMMM 'à' HH:mm"
    return f.string(from: Date(timeIntervalSince1970: ms / 1000))
}

struct PageAvis: View {
    @ObservedObject var modele: Modele
    @State private var vuAvant: Double = 0
    @State private var filtre: String?
    var body: some View {
        let genres = Array(Set(modele.avis.map(\.kind))).sorted { titreGenre($0) < titreGenre($1) }
        let montres = modele.avis.filter { filtre == nil || $0.kind == filtre }
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text("Notifications").font(.system(size: 15, weight: .bold, design: .rounded)).foregroundStyle(encre)
                Text("ce que le bot n'arrive pas à faire pour l'instant : il est passé à autre chose").font(.system(size: 12)).foregroundStyle(douce).lineLimit(1)
                Spacer()
                if genres.count > 1 {
                    filtreBouton("Tout", nil)
                    ForEach(genres, id: \.self) { filtreBouton(titreGenre($0), $0) }
                }
                if !montres.isEmpty {
                    BoutonPilote(titre: filtre == nil ? "Tout effacer" : "Effacer ceux-ci", image: "trash", aide: "Effacer ces notifications. Elles reviendront si le bot rebloque.") {
                        modele.effacerAvis(montres.map(\.id))
                    }
                }
                Bouton(image: "xmark", aide: "Revenir au tableau de bord") { modele.page = .tableau }
            }
            if montres.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "checkmark.seal.fill").font(.system(size: 30)).foregroundStyle(.green)
                    Text("Rien ne bloque le bot pour l'instant.").font(.system(size: 13, weight: .medium)).foregroundStyle(encre)
                    Text("Quand il n'arrive pas à faire quelque chose, il le note ici et passe à autre chose.").font(.system(size: 12)).foregroundStyle(douce)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 7) {
                        ForEach(montres) { a in
                            LigneAvis(avis: a, nouveau: a.last > vuAvant) { modele.effacerAvis([a.id]) }
                        }
                    }
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 16))
        .onAppear { vuAvant = modele.avisVus; modele.marquerAvisVus() }
        .onChange(of: modele.avis) { modele.marquerAvisVus() }
    }

    private func filtreBouton(_ titre: String, _ genre: String?) -> some View {
        let actif = filtre == genre
        return Button { filtre = genre } label: {
            Text(titre).font(.system(size: 11, weight: .semibold)).foregroundStyle(actif ? fond : douce)
                .padding(.horizontal, 9).padding(.vertical, 3).background(actif ? encre.opacity(0.85) : .white.opacity(0.07), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}
