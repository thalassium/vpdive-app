# Glossaire

**Boîte des groupes** : la liste des groupes Gabian d'un membre (projets et groupes de discussion), tenue une seule fois pour toute l'appli (`src/lib/groupInbox.ts`). Elle sait quels fils sont lus, lequel est ouvert, lesquels sont en sourdine, et combien de non-lus vont sur la pastille. La Messagerie, la pastille de l'onglet et la tuile Discussions la lisent (la fiche d'un projet ne montre qu'un aperçu de son fil, sans le marquer lu) ; les conversations VPDive n'en font pas partie.

**Sourdine** : un membre coupe les notifications d'un groupe pour lui seul, sans le quitter. Le groupe garde son compteur de non-lus dans la Messagerie mais ne fait plus monter la pastille.

## Adhésions (Gestion des adhésions)

**Saison** : la période d'adhésion, notée par son année de fin (2027 = 2026/2027). Le rapprochement ne regarde que la saison en cours. L'assurance, dans VPDive, se note à l'inverse par son année de début.

**Adhésion** : la cotisation au club pour la saison, payée sur HelloAsso. Dans VPDive, elle se lit comme la saison sur la fiche et le statut Membre (et non Invité).

**Licence** : la licence FFESSM de la saison, prise par le club sur Mon Club (export « Liste des licences ») et payée sur HelloAsso. Dans VPDive : le même numéro, valable jusqu'au 31/12 de l'année de fin de saison.

**Personne** : quelqu'un vu dans HelloAsso ou dans l'export FFESSM pour la saison, ou noté sur la saison dans VPDive. Une ligne de l'écran de rapprochement.

**Lien** : la Personne reconnue comme tel membre VPDive, par une preuve (même licence, même e-mail, même naissance et nom proche) ou par le choix d'un admin. Un lien choisi est gardé sans fin.

**Écart** : une information (Licence, Adhésion, Assurance, Brevets) qui n'est pas la même dans VPDive que dans la base qui fait foi. Chaque écart porte une seule action : une **correction** (l'appli l'écrit dans VPDive), un **cas** (à faire à la main, dans VPDive ou sur Mon Club), ou rien qu'un signalement.

**Écart ignoré** : un admin a regardé l'écart et ne veut plus qu'il soit proposé (« Ignorer »), pour la saison. Il revient si une des valeurs change.

**En attente d'inscription** : une Personne sans compte VPDive, et à qui aucun compte ne ressemble. Elle compte dans « À faire » tant qu'un admin ne l'a pas reliée ou ignorée ; l'inscription se fait dans VPDive.

**À relier** : un compte VPDive ressemble à la Personne, sans preuve. Un admin dit si c'est elle.

**En attente de rattachement** : un mineur (ou une Personne sans date de naissance connue) sans fiche à son nom, dont un parent (même nom de famille, ou payeur HelloAsso) a un compte VPDive. Un admin le rattache à ce compte : il devient **rattaché** (« Compte de [parent] »), et il n'y a plus rien à faire pour lui.

**Payeur** : qui a payé sur HelloAsso quand ce n'est pas la Personne, souvent un parent sans compte VPDive. Affiché entre parenthèses après le nom.

**À régler ailleurs** : un écart que VPDive ne peut pas corriger, entre HelloAsso et la FFESSM (licence payée mais pas prise, ou l'inverse) : à voir sur Mon Club ou avec la personne.
