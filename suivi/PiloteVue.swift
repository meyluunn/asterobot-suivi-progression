// La barre de pilotage, en haut du tableau de bord.
import AppKit
import SwiftUI

struct BoutonPilote: View {
    var titre: String
    var image: String
    var couleur: Color? = nil      // plein : l'action principale
    var aide: String
    var action: () -> Void
    @Environment(\.isEnabled) private var actif
    @State private var dessus = false
    var body: some View {
        Button(action: action) {
            Label(titre, systemImage: image).labelStyle(.titleAndIcon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(couleur != nil ? fond : dessus ? encre : encre.opacity(0.86))
                .padding(.horizontal, 11).frame(height: 28)
                .background(couleur.map { AnyShapeStyle($0.opacity(dessus ? 1 : 0.9)) } ?? AnyShapeStyle(.white.opacity(dessus ? 0.15 : 0.08)), in: Capsule())
                .contentShape(Capsule()).fixedSize()
        }
        .buttonStyle(.plain).onHover { dessus = $0 && actif }.opacity(actif ? 1 : 0.4)
        .help(aide)
    }
}

// Deux choix côte à côte : le mode bot et le mode MITM.
struct ChoixMode: View {
    @ObservedObject var pilote: Pilote
    var body: some View {
        HStack(spacing: 2) {
            morceau("Mode bot", "cpu", choisi: !pilote.mitm, aide: "Le bot joue seul. Dofus doit rester fermé.") { pilote.lancerBot() }
            morceau("Mode MITM", "person.fill", choisi: pilote.mitm, aide: "Arrête le bot proprement, puis te laisse jouer dans Dofus.") { pilote.passerMitm() }
        }
        .padding(2).background(.white.opacity(0.07), in: Capsule())
        .accessibilityElement(children: .contain).accessibilityLabel("Mode")
    }

    private func morceau(_ titre: String, _ image: String, choisi: Bool, aide: String, _ action: @escaping () -> Void) -> some View {
        Button { if !choisi { action() } } label: {
            Label(titre, systemImage: image).font(.system(size: 12, weight: .semibold))
                .foregroundStyle(choisi ? fond : douce)
                .padding(.horizontal, 11).frame(height: 24)
                .background(choisi ? (titre == "Mode MITM" ? Color.blue.opacity(0.85) : encre.opacity(0.85)) : .clear, in: Capsule())
                .contentShape(Capsule()).fixedSize()
        }
        .buttonStyle(.plain).help(choisi ? "\(titre) : en cours" : aide)
        .accessibilityAddTraits(choisi ? .isSelected : [])
    }
}

struct BarrePilotage: View {
    @ObservedObject var pilote: Pilote
    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 7) {
                Circle().fill(pilote.ouvert ? Color.green : pilote.processus ? .orange : .gray).frame(width: 6, height: 6)
                Text(pilote.processus && !pilote.ouvert ? "Asterobot démarre" : "Asterobot")
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
            }
            .fixedSize()
            .help(pilote.ouvert ? "Asterobot ouvert" : "Asterobot fermé")
            Rectangle().fill(.white.opacity(0.12)).frame(width: 1, height: 16)
            bot
            Spacer(minLength: 4)
            nouvelles
            maintenance
        }
        .padding(.horizontal, 10).frame(height: 37)
        .background(.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 10))
        .disabled(pilote.occupe)
    }

    private var maintenance: some View {
        Menu {
            if pilote.ouvert {
                Button("Ouvrir la page web", systemImage: "arrow.up.right.square") { pilote.ouvrirPageWeb() }
                Button("Quitter Asterobot…", systemImage: "power") { confirmerQuitter() }
            } else {
                Button("Lancer Asterobot", systemImage: "play.fill") { pilote.lancerAsterobot() }
            }
            Divider()
            if let v = pilote.majPrete {
                Button("Installer Asterobot \(v)…", systemImage: "arrow.down.circle.fill") { confirmerMaj(pilote) }
            } else {
                Button("Vérifier les mises à jour", systemImage: "arrow.triangle.2.circlepath") { pilote.verifierMaj() }
            }
        } label: {
            Image(systemName: pilote.majPrete == nil ? "ellipsis.circle" : "arrow.down.circle.fill")
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(pilote.majPrete == nil ? douce : or)
                .frame(width: 26, height: 27)
                .contentShape(Rectangle())
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help(pilote.majPrete.map { "Mise à jour Asterobot \($0) disponible" } ?? "Options d’Asterobot")
        .accessibilityLabel("Options d’Asterobot")
    }

    @ViewBuilder private var bot: some View {
        let joue = pilote.connecte && pilote.script
        if joue {
            BoutonPilote(titre: "Arrêter le bot", image: "stop.fill", aide: "Arrêter le script après le combat en cours, puis déconnecter le personnage") { pilote.arreterBot() }
        } else {
            BoutonPilote(titre: "Lancer le bot", image: "play.fill", couleur: pilote.mitm || !pilote.ouvert ? nil : .green,
                         aide: pilote.ouvert ? "Connecter le personnage et lancer le script progression" : "Ouvrir Asterobot, puis lancer le bot") { pilote.lancerBot() }
        }
        ChoixMode(pilote: pilote)
    }

    @ViewBuilder private var nouvelles: some View {
        if let travail = pilote.travail {
            HStack(spacing: 7) {
                ProgressView().controlSize(.small).tint(encre)
                Text(travail).font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1)
            }
            .help(travail)
        } else if let m = pilote.message, Date().timeIntervalSince(m.date) < 120 || m.erreur {
            HStack(spacing: 6) {
                Image(systemName: m.erreur ? "exclamationmark.triangle.fill" : "checkmark.circle.fill").foregroundStyle(m.erreur ? Color.orange : .green)
                Text(m.texte).font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1).truncationMode(.middle)
                Button { pilote.message = nil } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(douce) }
                    .buttonStyle(.plain).help("Effacer ce message")
            }
            .help(m.texte)
        } else {
            Label(pilote.derniereCopie.map { "Sauvegarde : \(depuis($0.timeIntervalSince1970 * 1000))" } ?? "Sauvegarde : aucune copie", systemImage: "externaldrive.fill")
                .font(.system(size: 11)).foregroundStyle(douce)
                .help("La mémoire du bot est copiée sur ce Mac toutes les 2 minutes, tant que l'app est ouverte.\nDossier : \(dossierDonnees)/sauvegardes")
        }
    }

    private func confirmerQuitter() {
        let alerte = NSAlert()
        alerte.messageText = "Quitter Asterobot ?"
        alerte.informativeText = "Le script s'arrête après le combat en cours, le personnage se déconnecte et sa mémoire est sauvegardée. Ensuite Asterobot se ferme."
        alerte.addButton(withTitle: "Quitter Asterobot")
        alerte.addButton(withTitle: "Annuler")
        NSApp.activate(ignoringOtherApps: true)
        if alerte.runModal() == .alertFirstButtonReturn { pilote.quitterAsterobot() }
    }
}

@MainActor func confirmerMaj(_ pilote: Pilote) {
    guard let v = pilote.majPrete else { return }
    let alerte = NSAlert()
    alerte.messageText = "Installer Asterobot \(v) ?"
    alerte.informativeText = "Le script s'arrête après le combat en cours, le personnage se déconnecte et sa mémoire est sauvegardée. Asterobot est remplacé puis relancé, et le bot reprend s'il jouait. L'ancienne version est gardée dans \(Pilote.dossierMaj)."
    alerte.addButton(withTitle: "Mettre à jour")
    alerte.addButton(withTitle: "Plus tard")
    NSApp.activate(ignoringOtherApps: true)
    if alerte.runModal() == .alertFirstButtonReturn { pilote.mettreAJour() }
}
