import SwiftUI

private let accentActivite = Color(red: 0.53, green: 0.77, blue: 1)
private let surface = Color(red: 0.118, green: 0.133, blue: 0.188)
private let bord = Color.white.opacity(0.095)

struct DispositionActions<Contenu: View>: View {
    @ViewBuilder var contenu: Contenu
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 7) { contenu }.fixedSize()
            VStack(alignment: .leading, spacing: 5) { contenu }
        }
    }
}

private enum DetailDashboard: String, Identifiable {
    case activite, objectif, ensuite, journal, combats, parcours
    var id: Self { self }

    var titre: String {
        switch self {
        case .activite: "Activité du bot"
        case .objectif: "Objectif en cours"
        case .ensuite: "Prochaines étapes"
        case .journal: "Dernières actions"
        case .combats: "Combats réalisés"
        case .parcours: "Parcours des stuffs"
        }
    }

    var symbole: String {
        switch self {
        case .activite: "waveform.path"
        case .objectif: "scope"
        case .ensuite: "arrow.turn.down.right"
        case .journal: "clock"
        case .combats: "bolt.fill"
        case .parcours: "point.topleft.down.to.point.bottomright.curvepath"
        }
    }
}

struct Dashboard: View {
    @ObservedObject var modele: Modele
    @State private var detail: DetailDashboard?
    @State private var element: String?
    @State private var tranche: Int?
    @State private var selectionCombat: String?

    private var v: Vue { modele.vue }
    private var activite: String { modele.etat == .enJeu ? (v.doing ?? "En attente de l’activité du script") : modele.etat.texte }
    private var etapes: [Etape] { v.goal ?? [] }
    private var paths: [Parcours] { v.paths ?? [] }

    var body: some View {
        GeometryReader { cadre in
            let largeur = cadre.size.width
            let hauteur = cadre.size.height
            let espace: CGFloat = largeur < 900 ? 9 : 13
            let marge: CGFloat = hauteur < 490 ? 10 : 15
            let bas = min(max(116, hauteur * 0.32), 420)
            VStack(spacing: espace) {
                bandeau(marge: marge).frame(maxHeight: hauteur < 490 ? 80 : 132)
                    .fixedSize(horizontal: false, vertical: true)
                    .layoutPriority(1)
                HStack(spacing: espace) {
                    objectif(marge: marge)
                    panneauPersonnage(marge: marge)
                        .frame(width: min(680, (largeur - espace) * (largeur < 900 ? 0.44 : 0.42)))
                }
                HStack(spacing: espace) {
                    prochaines(marge: marge)
                    journal(marge: marge)
                    parcours(marge: marge, compact: hauteur < 580)
                }
                .frame(height: bas)
            }
        }
        .sheet(item: $detail) { section in
            DetailTableau(section: section, modele: modele, activite: activite, element: $element, tranche: $tranche,
                          selectionCombat: $selectionCombat)
        }
    }

    private func bandeau(marge: CGFloat) -> some View {
        HStack(alignment: .center, spacing: marge) {
            ZStack {
                RoundedRectangle(cornerRadius: 12).fill(accentActivite.opacity(0.13))
                Image(systemName: v.fighting == true && modele.etat == .enJeu ? "bolt.fill" : DetailDashboard.activite.symbole)
                    .font(.system(size: 17, weight: .semibold)).foregroundStyle(accentActivite)
            }
            .frame(width: 38, height: 38)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text("ACTIVITÉ DU BOT").font(.system(size: 10, weight: .bold)).tracking(1.3).foregroundStyle(accentActivite)
                ViewThatFits(in: .vertical) {
                    Text(activite).fixedSize(horizontal: false, vertical: true)
                    Button { detail = .activite } label: {
                        Label("Lire l’activité complète", systemImage: "arrow.up.right").lineLimit(1)
                    }
                    .buttonStyle(.plain)
                    .help(activite)
                }
                .font(.system(size: marge == 10 ? 15 : 19, weight: .semibold))
                .foregroundStyle(encre)
                .textSelection(.enabled)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let date = v.updated, modele.etat == .enJeu, marge > 10 {
                Text(depuis(date)).font(.system(size: 11)).foregroundStyle(accentActivite)
                    .help("Dernière mise à jour").fixedSize()
            }
        }
        .padding(.horizontal, marge + 4)
        .padding(.vertical, marge)
        .frame(minHeight: 58)
        .background {
            RoundedRectangle(cornerRadius: 16).fill(LinearGradient(
                colors: [Color(red: 0.105, green: 0.222, blue: 0.373), Color(red: 0.081, green: 0.14, blue: 0.252)],
                startPoint: .topLeading, endPoint: .bottomTrailing))
        }
        .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(accentActivite.opacity(0.26)) }
    }

    private func objectif(marge: CGFloat) -> some View {
        CarteDashboard(section: .objectif, marge: marge, action: etapes.isEmpty ? nil : { detail = .objectif }) {
            if etapes.count > 1, etapes.allSatisfy({ $0.kind == "equipement" }) {
                ListeAjustee(elements: etapes, tailleLigne: 31) { etape in
                    LigneResume(titre: etape.title, symbole: style(etape.kind).0, couleur: style(etape.kind).1)
                        .help([etape.title, etape.detail].compactMap { $0 }.joined(separator: "\n"))
                }
            } else if let focus = etapes.last {
                let parents = Array(etapes.dropLast())
                let metier = parents.last { $0.kind == "metier" && $0.job != nil }
                let recette = parents.last { $0.kind == "fabrication" }
                let but = focus.purpose ?? recette?.purpose
                    ?? metier.map { "Pour " + $0.title.prefix(1).lowercased() + $0.title.dropFirst() }
                let racine = parents.first { $0 != metier && $0 != recette }
                let approche = focus.chain?.last(where: \.ok)
                let ingredients = etapes.reversed().compactMap(\.parts).first { $0.contains { $0.have < $0.need } }?
                    .filter { $0.have < $0.need } ?? []
                let couleur = couleurElement(v.element)
                VStack(alignment: .leading, spacing: marge == 10 ? 6 : 8) {
                    ResumeObjectif(etape: focus, recette: recette, but: but, metier: metier, couleur: couleur, compact: marge == 10)
                        .layoutPriority(1)
                    if let racine {
                        Label(racine.title, systemImage: "flag")
                            .font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
                            .lineLimit(1).help(racine.title)
                    }
                    GeometryReader { cadre in
                        complementObjectif(focus: focus, approche: approche,
                                           ingredients: ingredients, couleur: couleur, hauteur: cadre.size.height)
                    }
                    .layoutPriority(-1)
                    ActionsAchat(modele: modele).fixedSize(horizontal: false, vertical: true).layoutPriority(2)
                }
            } else {
                EtatVide(texte: "Aucun objectif en cours")
            }
        }
    }

    private func complementObjectif(focus: Etape, approche: Maillon?, ingredients: [Ressource], couleur: Color, hauteur: CGFloat) -> some View {
        let detail = focus.detail.flatMap { $0.isEmpty ? nil : $0 }
        return VStack(alignment: .leading, spacing: 6) {
            if hauteur >= 20, let detail {
                Text(detail).font(.system(size: 12)).foregroundStyle(douce).lineLimit(hauteur >= 42 ? 2 : 1)
                    .help(detail).fixedSize(horizontal: false, vertical: true)
            }
            if hauteur >= 54, let approche {
                Label(approche.way, systemImage: "arrow.turn.down.right").font(.system(size: 12)).foregroundStyle(couleur)
                    .lineLimit(1).help(approche.way)
            }
            if hauteur >= 106, !ingredients.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Ingrédients manquants").font(.system(size: 11, weight: .semibold)).foregroundStyle(douce)
                    GeometryReader { cadre in
                        IngredientsObjectif(ingredients: ingredients, couleur: couleur, cadre: cadre.size)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func panneauPersonnage(marge: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                choixPersonnage("Métiers", "hammer.fill", id: "metiers")
                choixPersonnage("Équipement porté", "shield.fill", id: "equipement")
            }
            .accessibilityElement(children: .contain)
            let equipement = modele.ongletPersonnage == "equipement"
            if equipement {
                GrilleEquipement(pieces: v.gear ?? [])
            } else {
                GrilleMetiers(metiers: modele.metiers, actif: etapes.last { $0.job != nil }?.job) { id in
                    modele.page = .progres(id)
                }
            }
            if equipement {
                LienCarte(titre: "Inventaire et bonus") {
                    modele.inventairePorte = true
                    modele.page = .inventaire
                }
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .padding(marge)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background { FondCarte() }
    }

    private func choixPersonnage(_ titre: String, _ symbole: String, id: String) -> some View {
        let choisi = modele.ongletPersonnage == id
        return Button { modele.ongletPersonnage = id } label: {
            Label(titre, systemImage: symbole)
                .font(.system(size: 11, weight: .semibold)).foregroundStyle(choisi ? encre : douce)
                .lineLimit(1).minimumScaleFactor(0.82)
                .padding(.horizontal, 8).frame(maxWidth: .infinity).frame(height: 27)
                .background(.white.opacity(choisi ? 0.10 : 0), in: RoundedRectangle(cornerRadius: 7))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(choisi ? .isSelected : [])
    }

    private func prochaines(marge: CGFloat) -> some View {
        let prochaines = v.next ?? []
        return CarteDashboard(section: .ensuite, marge: marge, action: prochaines.isEmpty ? nil : { detail = .ensuite }) {
            if prochaines.isEmpty {
                EtatVide(texte: "Aucune étape prévue")
            } else {
                ListeAjustee(elements: prochaines, tailleLigne: 31) { e in
                    LigneResume(titre: e.title, symbole: style(e.kind).0, couleur: style(e.kind).1)
                        .help([e.title, e.detail].compactMap { $0 }.joined(separator: "\n"))
                }
            }
        }
    }

    private func journal(marge: CGFloat) -> some View {
        let actions = v.history ?? []
        let combats = v.fights ?? []
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 4) {
                choixJournal("Actions", "clock", combats: false)
                choixJournal("Combats", "bolt.fill", combats: true)
                let disponible = modele.journalCombats ? !combats.isEmpty : !actions.isEmpty
                if disponible {
                    Bouton(image: "arrow.up.right", aide: modele.journalCombats ? "Ouvrir les combats réalisés" : "Ouvrir les dernières actions") {
                        if modele.journalCombats { ouvrirCombat(combats.first?.id) }
                        else { detail = .journal }
                    }
                }
            }
            .frame(height: 25)
            if modele.journalCombats {
                if combats.isEmpty {
                    EtatVide(texte: "En attente du prochain combat terminé")
                } else {
                    ListeAjustee(elements: combats, tailleLigne: 39) { combat in
                        ApercuCombat(combat: combat) { ouvrirCombat(combat.id) }
                    }
                }
            } else if actions.isEmpty {
                EtatVide(texte: "Aucune action enregistrée")
            } else {
                ListeAjustee(elements: actions, tailleLigne: 31) { a in
                    LigneJournal(action: a)
                }
            }
        }
        .padding(marge)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background { FondCarte() }
    }

    private func ouvrirCombat(_ id: String?) {
        selectionCombat = id
        detail = .combats
    }

    private func choixJournal(_ titre: String, _ symbole: String, combats: Bool) -> some View {
        let choisi = modele.journalCombats == combats
        return Button { modele.journalCombats = combats } label: {
            Label(titre, systemImage: symbole)
                .font(.system(size: 11, weight: .semibold)).foregroundStyle(choisi ? encre : douce)
                .lineLimit(1)
                .frame(maxWidth: .infinity).frame(height: 25)
                .background(.white.opacity(choisi ? 0.10 : 0), in: RoundedRectangle(cornerRadius: 7))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(choisi ? .isSelected : [])
    }

    private func parcours(marge: CGFloat, compact: Bool) -> some View {
        CarteDashboard(section: .parcours, marge: marge, action: paths.isEmpty ? nil : { detail = .parcours }) {
            if paths.isEmpty {
                EtatVide(texte: "Aucun parcours disponible")
            } else {
                if compact {
                    VStack(alignment: .leading, spacing: 4) {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 7), count: 2), spacing: 4) {
                            ForEach(paths.prefix(4), id: \.element) { p in
                                ligneParcours(p, compact: true)
                            }
                        }
                        if paths.count > 4 {
                            Text("+\(paths.count - 4) dans le détail").font(.system(size: 10)).foregroundStyle(douce)
                        }
                    }
                } else {
                    ListeAjustee(elements: paths, tailleLigne: 43) { p in
                        ligneParcours(p, compact: false)
                    }
                }
            }
        }
    }
    private func ligneParcours(_ p: Parcours, compact: Bool) -> some View {
        let niveau = p.target
        let pieces = niveau.map { p.pieces(de: $0) } ?? []
        let obtenues = pieces.filter { $0.have == true }.count
        let total = pieces.count
        let couleur = couleurElement(p.element)
        let nom = p.element.capitalized
        let titre = niveau.map { "Niveau \($0)" } ?? "Terminé"
        let attente = p.waits != nil
        let compteur = total > 0 ? "\(obtenues)/\(total)" : niveau == nil ? "✓" : "–"
        let precision = total > 0 ? "\(obtenues) pièces sur \(total)" : niveau == nil ? "" : "pièces indisponibles"
        let description = [nom, titre, attente ? "En attente" : "", precision].filter { !$0.isEmpty }.joined(separator: " · ")

        return VStack(alignment: .leading, spacing: 1) {
            Button {
                element = p.element
                tranche = niveau
                detail = .parcours
            } label: {
                HStack(spacing: compact ? 4 : 7) {
                    Circle().fill(couleur).frame(width: 6, height: 6)
                    Text(nom).font(.system(size: compact ? 11 : 12, weight: .semibold)).foregroundStyle(encre)
                        .lineLimit(1)
                    if compact, let niveau {
                        Text("\(niveau)").font(.system(size: 10, weight: .medium)).foregroundStyle(douce).monospacedDigit().fixedSize()
                    }
                    Spacer(minLength: 2)
                    if !compact {
                        HStack(spacing: 4) {
                            if attente {
                                Image(systemName: "hourglass").foregroundStyle(or)
                            }
                            Text(titre).foregroundStyle(douce).lineLimit(1)
                        }
                        .font(.system(size: 11, weight: .medium))
                    }
                    Text(compteur).font(.system(size: 11, weight: .semibold)).foregroundStyle(couleur).monospacedDigit().fixedSize()
                }
                .padding(.horizontal, compact ? 6 : 0).frame(height: compact ? 21 : 27)
                .background(.white.opacity(compact ? 0.045 : 0), in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(description)
            .accessibilityLabel(description)
            if !compact && total > 0 {
                Barre(part: part(Double(obtenues), Double(total)), couleur: couleur, hauteur: 3).padding(.bottom, 8)
            }
        }
    }

}

private struct FondCarte: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 15).fill(surface)
            .overlay { RoundedRectangle(cornerRadius: 15).strokeBorder(bord) }
    }
}

private struct CarteDashboard<Contenu: View>: View {
    var section: DetailDashboard
    var marge: CGFloat
    var action: (() -> Void)?
    @ViewBuilder var contenu: Contenu

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: section.symbole).font(.system(size: 12, weight: .semibold)).foregroundStyle(accentActivite)
                    .accessibilityHidden(true)
                Text(section.titre).font(.system(size: 13, weight: .semibold)).foregroundStyle(encre)
                    .lineLimit(1).minimumScaleFactor(0.82).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 2)
                if let action {
                    Bouton(image: "arrow.up.right", aide: "Ouvrir · \(section.titre)", action: action)
                }
            }
            .frame(height: 25)
            contenu
        }
        .padding(marge)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background { FondCarte() }
    }
}

private struct LienCarte: View {
    var titre: String
    var action: () -> Void
    @State private var survol = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Text(titre)
                Image(systemName: "arrow.up.right").font(.system(size: 9, weight: .semibold))
            }
            .font(.system(size: 11, weight: .semibold)).foregroundStyle(survol ? encre : accentActivite)
            .padding(.vertical, 3).contentShape(Rectangle())
        }
        .buttonStyle(.plain).onHover { survol = $0 }
    }
}

private struct EtatVide: View {
    var texte: String
    var body: some View {
        Text(texte).font(.system(size: 12)).foregroundStyle(douce)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private struct ResumeObjectif: View {
    var etape: Etape
    var recette: Etape?
    var but: String?
    var metier: Etape?
    var couleur: Color
    var compact: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .top, spacing: 9) {
                Vignette(image: Images.objet(etape.icon) ?? Images.metier(etape.job), genre: etape.kind, taille: compact ? 30 : 36)
                VStack(alignment: .leading, spacing: 4) {
                    Text(etape.title)
                        .font(.system(size: compact ? 15 : 19, weight: .semibold))
                        .foregroundStyle(encre)
                        .lineLimit(2).help(etape.title)
                    if let recette {
                        Text(recette.title)
                            .font(.system(size: 11, weight: .medium)).foregroundStyle(douce)
                            .lineLimit(2).help(recette.title)
                    }
                    if let but {
                        Text(but)
                            .font(.system(size: compact ? 11 : 12, weight: .semibold))
                            .foregroundStyle(accentActivite)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            let progression = etape.have == nil ? metier ?? etape : etape
            if let a = progression.have, let b = progression.need {
                HStack(spacing: 10) {
                    Barre(part: part(a, b), couleur: couleur, hauteur: 5)
                    Text("\(progression.kind == "metier" ? "Niv. " : "")\(nombre(a)) / \(nombre(b))").font(.system(size: 12, weight: .semibold))
                        .monospacedDigit().foregroundStyle(encre).fixedSize()
                }
                .accessibilityLabel("Progression, \(nombre(a)) sur \(nombre(b))")
            }
        }
        .padding(compact ? 8 : 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(couleur.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(couleur.opacity(0.18)) }
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ListeAjustee<Element, Ligne: View>: View {
    var elements: [Element]
    var tailleLigne: CGFloat
    @ViewBuilder var ligne: (Element) -> Ligne

    var body: some View {
        GeometryReader { cadre in
            let hauteur = max(0, cadre.size.height)
            let places = Int((hauteur + 2) / tailleLigne)
            let suite = elements.count > places
            let nombre = suite ? max(1, Int((hauteur - 14) / tailleLigne)) : elements.count
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(elements.prefix(nombre).enumerated()), id: \.offset) { _, element in
                    VStack(alignment: .leading, spacing: 0) { ligne(element) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if suite {
                    Text("+\(elements.count - nombre) dans le détail")
                        .font(.system(size: 10, weight: .medium)).foregroundStyle(douce)
                        .padding(.top, 3)
                }
            }
        }
    }
}

private struct LigneResume: View {
    var titre: String
    var symbole: String
    var couleur: Color
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: symbole).font(.system(size: 10, weight: .semibold)).foregroundStyle(couleur)
                .frame(width: 21, height: 21).background(couleur.opacity(0.13), in: RoundedRectangle(cornerRadius: 5))
                .accessibilityHidden(true)
            Text(titre).font(.system(size: 12, weight: .medium)).foregroundStyle(encre).lineLimit(1)
        }
        .frame(height: 28)
    }
}

private struct LigneJournal: View {
    var action: Action
    var complet = false
    var body: some View {
        let (symbole, couleur) = style(action.kind)
        HStack(alignment: complet ? .top : .center, spacing: 7) {
            if complet {
                Vignette(image: Images.objet(action.icon), genre: action.kind, taille: 29)
                Text(action.text).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
            } else {
                LigneResume(titre: action.text, symbole: symbole, couleur: couleur)
            }
            Spacer(minLength: 2)
            Text(depuis(action.date)).font(.system(size: 10)).foregroundStyle(douce).monospacedDigit().fixedSize()
        }
        .foregroundStyle(encre)
        .help(action.text)
        .accessibilityElement(children: .combine)
    }
}

private struct GrilleMetiers: View {
    var metiers: [Metier]
    var actif: Int?
    var ouvrir: (Int) -> Void

    var body: some View {
        if metiers.isEmpty {
            EtatVide(texte: "Les métiers s’afficheront à la connexion")
        } else {
            GeometryReader { cadre in
                let largeur = cadre.size.width
                let hauteur = cadre.size.height
                let colonnesAvecNoms = max(3, Int(largeur / 105))
                let lignesAvecNoms = (metiers.count + colonnesAvecNoms - 1) / colonnesAvecNoms
                let nomVisible = largeur >= 302 && hauteur >= CGFloat(lignesAvecNoms) * 31 - 4
                let colonnes = nomVisible ? colonnesAvecNoms : 5
                let lignes = (metiers.count + colonnes - 1) / colonnes
                let hauteurCase = min(nomVisible ? 77 : 54, max(20, (hauteur - CGFloat(lignes - 1) * 4) / CGFloat(lignes)))
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: colonnes), spacing: 4) {
                    ForEach(metiers, id: \.jobId) { m in
                        cellule(m, hauteur: hauteurCase, nomVisible: nomVisible)
                    }
                }
            }
        }
    }

    private func cellule(_ metier: Metier, hauteur: CGFloat, nomVisible: Bool) -> some View {
        let xp = XP(now: metier.experience, floor: metier.levelExperience, next: metier.nextLevelExperience)
        let fini = metier.level >= 200
        let nom = nomsMetiers[metier.jobId] ?? "Métier \(metier.jobId)"
        let cible = actif == metier.jobId
        return Button { ouvrir(metier.jobId) } label: {
            HStack(spacing: 4) {
                Vignette(image: Images.metier(metier.jobId), genre: "metier", taille: min(hauteur - 5, nomVisible ? 26 : 20))
                VStack(alignment: .leading, spacing: 2) {
                    if nomVisible {
                        Text(nom).font(.system(size: 10, weight: .medium)).foregroundStyle(douce).lineLimit(1).minimumScaleFactor(0.82)
                    }
                    Text("\(metier.level)").font(.system(size: 11, weight: .bold)).monospacedDigit()
                        .foregroundStyle(cible ? or : encre).lineLimit(1).fixedSize()
                    if hauteur >= 34 {
                        Barre(part: fini ? 1 : partXP(xp), couleur: cible ? or : accentActivite.opacity(0.65), hauteur: 2)
                    }
                }
            }
            .padding(.horizontal, nomVisible ? 6 : 3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: hauteur)
            .background((cible ? or.opacity(0.11) : .white.opacity(0.048)), in: RoundedRectangle(cornerRadius: 7))
            .overlay { RoundedRectangle(cornerRadius: 7).strokeBorder(cible ? or.opacity(0.65) : .clear) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("\(nom), niveau \(metier.level)\n" + (fini ? "Niveau maximum" : "\(nombre(xp.now - xp.floor)) / \(nombre(xp.next - xp.floor)) XP") + (cible ? "\nObjectif en cours" : ""))
        .accessibilityLabel("\(nom), niveau \(metier.level)" + (cible ? ", objectif en cours" : ""))
    }
}

private struct GrilleEquipement: View {
    var pieces: [Piece]
    var body: some View {
        if pieces.isEmpty {
            EtatVide(texte: "Aucun équipement porté")
        } else {
            GeometryReader { cadre in
                let colonnes = cadre.size.width >= 490 && cadre.size.height < 210 ? 8 : 4
                let lignes = (pieces.count + colonnes - 1) / colonnes
                let hauteur = min(104, max(19, (cadre.size.height - CGFloat(lignes - 1) * 4) / CGFloat(lignes)))
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: colonnes), spacing: 4) {
                    ForEach(Array(pieces.enumerated()), id: \.offset) { _, p in
                        cellule(p, hauteur: hauteur)
                    }
                }
            }
        }
    }

    private func cellule(_ piece: Piece, hauteur: CGFloat) -> some View {
        let bonus = (piece.effects ?? []).map { "\($0.name) \(nombre($0.value))" }.joined(separator: "\n")
        return GeometryReader { cadre in
            VStack(spacing: 1) {
                Vignette(image: Images.objet(piece.icon), genre: "equipement",
                         taille: min(36, max(10, cadre.size.height * 0.43)))
                Text(piece.name)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(encre)
                    .multilineTextAlignment(.center)
                    .lineLimit(4)
                    .minimumScaleFactor(0.35)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(.horizontal, 3).padding(.vertical, 2)
            .frame(width: cadre.size.width, height: cadre.size.height)
            .background(.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 7))
        }
        .frame(height: hauteur)
        .help("\(piece.name), niveau \(piece.level)" + (bonus.isEmpty ? "" : "\n\(bonus)"))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(piece.name), niveau \(piece.level) \(bonus)")
    }

}

private struct DetailTableau: View {
    var section: DetailDashboard
    @ObservedObject var modele: Modele
    var activite: String
    @Binding var element: String?
    @Binding var tranche: Int?
    @Binding var selectionCombat: String?
    @Environment(\.dismiss) private var fermer

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: section.symbole).foregroundStyle(accentActivite)
                Text(section.titre).font(.system(size: 18, weight: .semibold)).foregroundStyle(encre)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Fermer") { fermer() }.keyboardShortcut(.cancelAction)
            }
            .padding(18)
            Divider()
            ScrollViewReader { lecteur in
              ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch section {
                    case .activite:
                        Text(activite).textSelection(.enabled).font(.system(size: 16, weight: .semibold))
                        Label(positionPersonnage(modele.vue), systemImage: "mappin.circle.fill").foregroundStyle(douce)
                    case .objectif:
                        liste(modele.vue.goal ?? [], objectif: true)
                    case .ensuite:
                        liste(modele.vue.next ?? [], objectif: false)
                    case .journal:
                        ForEach(Array((modele.vue.history ?? []).enumerated()), id: \.offset) { _, action in
                            LigneJournal(action: action, complet: true)
                        }
                    case .combats:
                        ListeCombats(combats: modele.vue.fights ?? [], selection: $selectionCombat)
                    case .parcours:
                        detailParcours
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18)
              }
              .onAppear {
                  if section == .combats, let id = selectionCombat { lecteur.scrollTo(id, anchor: .top) }
              }
            }
        }
        .frame(minWidth: 450, idealWidth: 635, minHeight: 320, idealHeight: 490)
        .background(fond)
        .environment(\.colorScheme, .dark)
    }

    private func liste(_ etapes: [Etape], objectif: Bool) -> some View {
        ForEach(Array(etapes.enumerated()), id: \.offset) { i, etape in
            LigneEtape(etape: etape, derniere: i == etapes.count - 1, couleur: couleurElement(modele.vue.element),
                       ressources: true, raisonnement: objectif)
        }
    }

    @ViewBuilder private var detailParcours: some View {
        let parcours = modele.vue.paths ?? []
        if let p = parcours.first(where: { $0.element == element }) ?? parcours.first {
            let couleur = couleurElement(p.element)
            let niveau = p.tiers.contains(tranche ?? -1) ? tranche : p.target ?? p.tiers.last
            let pieces = niveau.map { p.pieces(de: $0) } ?? []
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 95), spacing: 6)], spacing: 6) {
                ForEach(parcours, id: \.element) { autre in
                    choixParcours(autre.element.capitalized, couleur: couleurElement(autre.element), choisi: autre.element == p.element) {
                        element = autre.element
                        tranche = autre.target
                    }
                }
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 50), spacing: 6)], spacing: 6) {
                ForEach(p.tiers, id: \.self) { t in
                    choixParcours("\(t)", symbole: t <= p.done ? "checkmark" : t == p.target ? "scope" : nil,
                                  couleur: couleur, choisi: t == niveau) { tranche = t }
                        .help("Niveau \(t)" + (t <= p.done ? ", terminé" : t == p.target ? ", objectif" : ""))
                }
            }
            if let niveau, !pieces.isEmpty {
                let eus = pieces.filter { $0.have == true }.count
                Text("Stuff niveau \(niveau) · \(eus) / \(pieces.count) pièces").font(.system(size: 14, weight: .semibold))
            }
            if niveau == p.target, let attente = p.waits {
                let prerequis = attente.elements.map { "\($0) \(attente.tier)" }.joined(separator: ", ")
                Label("En attente de \(prerequis)", systemImage: "hourglass").font(.system(size: 12)).foregroundStyle(or)
            }
            ForEach(Array(pieces.enumerated()), id: \.offset) { _, piece in
                HStack(spacing: 10) {
                    Vignette(image: Images.objet(piece.icon), genre: "equipement", taille: 30)
                    Text(piece.name).font(.system(size: 13))
                    Spacer(minLength: 4)
                    Text(piece.have == true ? "Obtenu" : "À obtenir").font(.system(size: 11)).foregroundStyle(piece.have == true ? couleur : douce)
                }
                .padding(7).background(.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 8))
            }
            if pieces.isEmpty { Text("Aucune pièce renseignée pour cette tranche").font(.system(size: 12)).foregroundStyle(douce) }
        } else {
            Text("Aucun parcours disponible").foregroundStyle(douce)
        }
    }

    private func choixParcours(_ titre: String, symbole: String? = nil, couleur: Color, choisi: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let symbole { Image(systemName: symbole).font(.system(size: 9, weight: .bold)) }
                Text(titre).font(.system(size: 12, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(choisi ? fond : couleur)
            .frame(maxWidth: .infinity).frame(height: 27)
            .background(couleur.opacity(choisi ? 1 : 0.13), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(choisi ? .isSelected : [])
    }
}

private struct IngredientsObjectif: View {
    var ingredients: [Ressource]
    var couleur: Color
    var cadre: CGSize
    var body: some View {
        let manquants = ingredients.filter { $0.have < $0.need }
        let colonnes = max(1, Int((cadre.width + 5) / 180))
        let lignes = max(0, Int((cadre.height - 16) / 37))
        let affiches = min(manquants.count, lignes * colonnes)
        VStack(alignment: .leading, spacing: 4) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: colonnes), spacing: 5) {
                ForEach(Array(manquants.prefix(affiches).enumerated()), id: \.offset) { _, r in
                    HStack(spacing: 6) {
                        Vignette(image: Images.objet(r.icon), genre: "recherche", taille: 24)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(r.name).font(.system(size: 11, weight: .medium)).foregroundStyle(encre).lineLimit(1)
                            Barre(part: part(r.have, r.need), couleur: couleur, hauteur: 2)
                        }
                        Text("\(nombre(r.have))/\(nombre(r.need))").font(.system(size: 10, weight: .semibold))
                            .monospacedDigit().foregroundStyle(douce).fixedSize()
                    }
                    .padding(4).background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 7))
                    .help("\(r.name), \(nombre(r.have)) sur \(nombre(r.need))")
                }
            }
            let autres = manquants.count - affiches
            let completes = ingredients.count - manquants.count
            if cadre.height >= 14 && (autres > 0 || completes > 0) {
                Text([autres > 0 ? "\(autres) à obtenir en plus" : nil,
                      completes > 0 ? "\(completes) en stock" : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 10)).foregroundStyle(douce)
            }
        }
    }
}

struct FiltresAdaptatifs: Layout {
    var espace: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let (_, taille) = positions(largeur: proposal.width ?? .infinity, sousVues: subviews)
        return taille
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (cadres, _) = positions(largeur: bounds.width, sousVues: subviews)
        for (vue, cadre) in zip(subviews, cadres) {
            vue.place(at: CGPoint(x: bounds.minX + cadre.minX, y: bounds.minY + cadre.minY),
                      anchor: .topLeading, proposal: ProposedViewSize(cadre.size))
        }
    }

    private func positions(largeur: CGFloat, sousVues: Subviews) -> ([CGRect], CGSize) {
        var cadres: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var ligne: CGFloat = 0
        var etendue: CGFloat = 0
        for vue in sousVues {
            let ideal = vue.sizeThatFits(.unspecified)
            let taille = ideal.width <= largeur ? ideal : vue.sizeThatFits(ProposedViewSize(width: largeur, height: nil))
            if x > 0, x + taille.width > largeur {
                x = 0
                y += ligne + espace
                ligne = 0
            }
            cadres.append(CGRect(x: x, y: y, width: taille.width, height: taille.height))
            ligne = max(ligne, taille.height)
            etendue = max(etendue, x + taille.width)
            x += taille.width + espace
        }
        return (cadres, CGSize(width: etendue, height: y + ligne))
    }
}
