# Règles de code

Lues à la relecture (`/code-review`). Ce qu'un outil vérifie (lint, types, code mort avec `npm run knip`) n'est pas ici.

## Écrans

- **L'écran montre, il ne se raconte pas.** Titres, données, actions, messages d'état utiles (erreur, liste vide en une phrase) : rien d'autre. Un résumé (« 3 sorties à partir d'hier »), un sous-titre qui répète le contexte, un paragraphe d'explication sous un titre, un « Choisissez… » sont à retirer.

## Code

- **Commentaires en français, sur le pourquoi.** Une ligne, quand le code ne peut pas le dire : une règle VPDive, une limite, un piège. Pas de commentaire qui paraphrase la ligne suivante.
- **Un raccourci assumé porte `shortcut: <sa limite>, <quand y revenir>`.** Sans ce marqueur, un raccourci est un défaut de relecture.
- **Une seule source pour une règle métier.** Une règle (licence FFESSM, statut d'une sortie, droits d'un rôle) vit dans `src/lib` ou `server/`, et les écrans l'importent ; deux versions qui divergent sont un défaut.
- **Le serveur vérifie les droits, jamais l'écran seul.** Un bouton masqué côté appli a sa garde 403 côté `server/`, avec un test.
