import SwiftUI

struct ButinCombat: Codable, Hashable, Identifiable {
    var id: Int
    var name: String
    var count: Int
    var icon: Int?

    var libelle: String { "\(count)× \(name)" }
}

struct BilanCombat: EntreeJournal, Hashable {
    var id: String
    var date: Double
    var zone: String?
    var outcome: String
    var durationMs: Double?
    var rounds: Int?
    var monsters: [ButinCombat]
    var items: [ButinCombat]?
    var kamas: Double?
    var xp: Double?

    var titre: String {
        monsters.isEmpty ? "Composition indisponible" : monsters.map(\.libelle).joined(separator: ", ")
    }

    var resultat: (titre: String, symbole: String, couleur: Color) {
        switch outcome {
        case "win": ("Victoire", "checkmark.circle.fill", .green)
        case "loss": ("Défaite", "xmark.circle.fill", .red)
        case "draw": ("Égalité", "minus.circle.fill", .orange)
        default: ("Combat terminé", "bolt.fill", douce)
        }
    }

    var contexte: String {
        var infos = [dateFr(Date(timeIntervalSince1970: date / 1000), "d MMM · HH:mm")]
        if let zone, !zone.isEmpty { infos.append(zone) }
        if let durationMs, durationMs > 0 {
            let sec = Int(durationMs / 1000)
            infos.append(sec < 60 ? "\(sec) s" : "\(sec / 60) min \(sec % 60) s")
        }
        if let rounds, rounds > 0 { infos.append("\(rounds) tour\(rounds == 1 ? "" : "s")") }
        return infos.joined(separator: " · ")
    }
}

struct ApercuCombat: View {
    var combat: BilanCombat
    var ouvrir: () -> Void

    var body: some View {
        let resultat = combat.resultat
        Button(action: ouvrir) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 5) {
                    Image(systemName: resultat.symbole).foregroundStyle(resultat.couleur).accessibilityHidden(true)
                    Text(combat.titre).fontWeight(.semibold).lineLimit(1).foregroundStyle(encre)
                    Spacer(minLength: 2)
                    Text(depuis(combat.date)).font(.system(size: 10)).foregroundStyle(douce).fixedSize()
                }
                GainsCombat(combat: combat, compact: true)
                    .padding(.leading, 14)
            }
            .font(.system(size: 11))
            .frame(height: 37)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("\(resultat.titre) · \(combat.titre)\n\(combat.contexte)")
    }
}

private struct GainsCombat: View {
    var combat: BilanCombat
    var compact = false

    var body: some View {
        FiltresAdaptatifs(espace: compact ? 6 : 12) {
            gain(combat.xp.map { "\(nombre($0)) XP" } ?? "XP —", symbole: "sparkles", couleur: Color(red: 0.53, green: 0.77, blue: 1))
            gain(combat.kamas.map { "\(nombre($0)) k" } ?? "Kamas —", symbole: "circle.circle.fill", couleur: or)
            if compact, let items = combat.items {
                let quantite = items.reduce(0) { $0 + $1.count }
                gain(String(quantite), symbole: "shippingbox.fill", couleur: douce)
                    .accessibilityLabel("\(quantite) objets obtenus")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func gain(_ texte: String, symbole: String, couleur: Color) -> some View {
        Label(texte, systemImage: symbole)
            .font(.system(size: compact ? 10 : 12, weight: .semibold)).monospacedDigit()
            .foregroundStyle(couleur).fixedSize()
    }
}

struct ListeCombats: View {
    var combats: [BilanCombat]
    @Binding var selection: String?

    var body: some View {
        if combats.isEmpty {
            Text("Le prochain combat terminé apparaîtra ici.").font(.system(size: 13)).foregroundStyle(douce)
        } else {
            LazyVStack(alignment: .leading, spacing: 8) {
                ForEach(combats) { combat in
                    let actif = combat.id == selection
                    let resultat = combat.resultat
                    VStack(alignment: .leading, spacing: 12) {
                        Button {
                            selection = actif ? nil : combat.id
                        } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: resultat.symbole).foregroundStyle(resultat.couleur).padding(.top, 2)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(combat.titre).font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(encre).fixedSize(horizontal: false, vertical: true)
                                    Text(resultat.titre + " · " + combat.contexte).font(.system(size: 11)).foregroundStyle(douce)
                                    GainsCombat(combat: combat)
                                }
                                Spacer(minLength: 4)
                                Image(systemName: actif ? "chevron.up" : "chevron.down")
                                    .font(.system(size: 11, weight: .semibold)).foregroundStyle(douce).padding(.top, 2)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(actif ? .isSelected : [])
                        if actif { butin(combat.items) }
                    }
                    .padding(11)
                    .background(.white.opacity(actif ? 0.08 : 0.045), in: RoundedRectangle(cornerRadius: 10))
                    .id(combat.id)
                }
            }
        }
    }

    private func butin(_ items: [ButinCombat]?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Butin").font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
                .accessibilityAddTraits(.isHeader)
            if let items, !items.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 165), spacing: 7)], alignment: .leading, spacing: 7) {
                    ForEach(items) { objet in
                        HStack(spacing: 6) {
                            Vignette(image: Images.objet(objet.icon), genre: "objet", taille: 24)
                            Text(objet.libelle).font(.system(size: 11)).foregroundStyle(encre)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(4)
                    }
                }
            } else {
                Text(items == nil ? "Butin indisponible" : "Aucun objet obtenu").font(.system(size: 12)).foregroundStyle(douce)
            }
        }
    }
}
