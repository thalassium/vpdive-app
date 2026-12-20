# Glossaire

**Boîte des groupes** : la liste des groupes Gabian d'un membre (projets et groupes de discussion), tenue une seule fois pour toute l'appli (`src/lib/groupInbox.ts`). Elle sait quels fils sont lus, lequel est ouvert, lesquels sont en sourdine, et combien de non-lus vont sur la pastille. La Messagerie, la pastille de l'onglet, la tuile Discussions et le fil d'un projet la lisent ; les conversations VPDive n'en font pas partie.

**Sourdine** : un membre coupe les notifications d'un groupe pour lui seul, sans le quitter. Le groupe garde son compteur de non-lus dans la Messagerie mais ne fait plus monter la pastille.
