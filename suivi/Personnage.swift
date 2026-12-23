import SwiftUI

private func valeurBonus(_ bonus: Bonus) -> String {
    let signe = bonus.value > 0 ? "+" : ""
    let intervalle = bonus.max.map { " à \(nombre($0))" } ?? ""
    return "\(signe)\(nombre(bonus.value))\(intervalle)"
}

struct PageInventaire: View {
    @ObservedObject var modele: Modele
    @State private var categorie = -1
    @State private var recherche = ""

    private let sections: [(Int, String)] = [(-1, "Tout"), (0, "Équipement"), (1, "Consommables"), (2, "Ressources"), (3, "Autres")]

    var body: some View {
        let sac = modele.vue.inventory ?? []
        let pieces = modele.vue.gear ?? []
        let visibles = sac.filter { objet in
            (categorie == -1 || (categorie == 3 ? objet.category > 2 || objet.category < 0 : objet.category == categorie)) &&
            (recherche.isEmpty || objet.name.localizedCaseInsensitiveContains(recherche) || objet.type.localizedCaseInsensitiveContains(recherche))
        }
        VStack(spacing: 12) {
            HStack {
                TitrePage(titre: "Inventaire") { modele.page = .tableau }
                Spacer()
                Text("\(sac.count) piles dans le sac · \(pieces.count) objets portés")
                    .font(.system(size: 12)).foregroundStyle(douce)
            }
            HStack(spacing: 8) {
                Puce(texte: "Dans le sac", symbole: "backpack.fill", actif: !modele.inventairePorte) { modele.inventairePorte = false }
                Puce(texte: "Équipement porté", symbole: "shield.fill", actif: modele.inventairePorte) { modele.inventairePorte = true }
                Spacer()
                if !modele.inventairePorte {
                    TextField("Chercher un objet", text: $recherche).textFieldStyle(.roundedBorder).frame(maxWidth: 250)
                }
            }
            if !modele.inventairePorte {
                FiltresAdaptatifs {
                    ForEach(sections, id: \.0) { id, titre in
                        Puce(texte: titre, symbole: nil, actif: categorie == id) { categorie = id }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            ScrollView {
                if modele.inventairePorte {
                    equipement(pieces)
                } else {
                    contenuSac(visibles, vide: sac.isEmpty)
                }
            }
            .id(modele.inventairePorte)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func contenuSac(_ objets: [ObjetSac], vide: Bool) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 225), spacing: 8)], alignment: .leading, spacing: 8) {
            ForEach(objets, id: \.uid) { objet in
                HStack(spacing: 9) {
                    Vignette(image: Images.objet(objet.icon), genre: "objet", taille: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(objet.name).font(.system(size: 12, weight: .semibold)).foregroundStyle(encre)
                        Text("\(objet.type) · niveau \(objet.level)").font(.system(size: 11)).foregroundStyle(douce)
                    }
                    Spacer(minLength: 4)
                    Text("× \(nombre(Double(objet.quantity)))").font(.system(size: 12, weight: .bold)).foregroundStyle(or).monospacedDigit().fixedSize()
                }
                .padding(9).frame(maxWidth: .infinity, alignment: .leading)
                .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 9))
            }
        }
        .overlay(alignment: .topLeading) {
            if objets.isEmpty {
                Text(vide ? "Inventaire en attente des données du jeu" : "Aucun objet dans cette sélection")
                    .font(.system(size: 12)).foregroundStyle(douce)
            }
        }
        .frame(minHeight: 20, alignment: .top)
    }

    private func equipement(_ pieces: [Piece]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if pieces.isEmpty { Text("Aucun objet équipé").font(.system(size: 12)).foregroundStyle(douce) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 210), spacing: 8, alignment: .topLeading)], alignment: .leading, spacing: 8) {
                ForEach(Array(pieces.enumerated()), id: \.offset) { _, piece in
                    VStack(alignment: .leading, spacing: 7) {
                        HStack(spacing: 8) {
                            Vignette(image: Images.objet(piece.icon), genre: "equipement", taille: 32)
                            Text(piece.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre)
                            Spacer(minLength: 4)
                            Text("Niv. \(piece.level)").font(.system(size: 10)).foregroundStyle(douce).fixedSize()
                        }
                        if let effets = piece.effects, !effets.isEmpty {
                            ForEach(Array(effets.enumerated()), id: \.offset) { _, bonus in
                                HStack(spacing: 6) {
                                    Text(valeurBonus(bonus)).foregroundStyle(bonus.value < 0 ? .orange : .green)
                                        .monospacedDigit().frame(minWidth: 38, alignment: .trailing)
                                    Text(bonus.name).foregroundStyle(douce)
                                }
                                .font(.system(size: 11))
                            }
                        } else {
                            Text("Bonus en attente des données du jeu").font(.system(size: 11)).foregroundStyle(douce)
                        }
                    }
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
                }
            }
        }
    }
}

struct PageCaracteristiques: View {
    @ObservedObject var modele: Modele
    private let premieres = [0, 1, 23, 19, 11, 10, 12, 13, 14, 15, 25, 16, 18, 26, 44]

    var body: some View {
        let stats = (modele.vue.characteristics ?? []).sorted {
            if $0.visible != $1.visible { return $0.visible }
            let a = premieres.firstIndex(of: $0.id) ?? 1000 + $0.id
            let b = premieres.firstIndex(of: $1.id) ?? 1000 + $1.id
            return a == b ? $0.name < $1.name : a < b
        }
        VStack(spacing: 12) {
            HStack {
                TitrePage(titre: "Caractéristiques") { modele.page = .tableau }
                Spacer()
                Text("\(stats.count) caractéristiques reçues du jeu").font(.system(size: 12)).foregroundStyle(douce)
            }
            Carte(titre: "\(modele.vue.name ?? "Personnage") · niveau \(modele.vue.level ?? 0)", note: "Total actuel · base · bonus d'équipement et de monture") {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 210), spacing: 8)], spacing: 8) {
                        ForEach(stats, id: \.id) { stat in
                            VStack(alignment: .leading, spacing: 5) {
                                Text(stat.name).font(.system(size: 11, weight: .medium)).foregroundStyle(douce).lineLimit(1)
                                Text(nombre(stat.total)).font(.system(size: 20, weight: .bold, design: .rounded)).foregroundStyle(encre).monospacedDigit()
                                HStack(spacing: 8) {
                                    Text("Base \(nombre(stat.base))")
                                    if stat.equipment != 0 { Text("Équipement \(stat.equipment > 0 ? "+" : "")\(nombre(stat.equipment))").foregroundStyle(stat.equipment > 0 ? .green : .orange) }
                                }.font(.system(size: 10)).foregroundStyle(douce).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                            .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
                        }
                    }.padding(.trailing, 5)
                    if stats.isEmpty { Text("Caractéristiques en attente du prochain relevé du jeu.").font(.system(size: 12)).foregroundStyle(douce).padding(25) }
                }
            }
        }
    }
}
