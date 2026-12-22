# 0001 — Rapprochement des adhésions : VPDive se met à jour sur HelloAsso et la FFESSM

Date : 21/12/2026, écran revu le 22/12/2026 (deux fois : groupes de colonnes, puis le compte d’abord)

## Contexte

VPDive est le fichier maître des membres, mais il est tenu à la main. HelloAsso (paiements) et la FFESSM (licences, brevets, via les exports Mon Club) disent ce qui est vrai pour leur part. La V1 répartissait la comparaison sur trois écrans (Diagnostic, Corrections rapides, Arbitrage) : on ne voyait pas quoi mettre à jour ni où.

## Décision

- **Une seule base est écrite : VPDive.** HelloAsso et la FFESSM sont lues seulement. Un écart côté FFESSM (licence payée, pas prise) est signalé, et se règle à la main sur Mon Club.
- **Ce qui fait foi, par information :**

  | Information | Fait foi | Écrit dans VPDive |
  |---|---|---|
  | Licence (numéro, fin) | FFESSM | oui |
  | Brevets | FFESSM | oui |
  | Assurance | FFESSM, sinon HelloAsso | oui, sauf une assurance autre (DAN…) |
  | Adhésion de la saison | HelloAsso | oui (saison, statut Membre ou Invité ; le statut et le retrait d'une saison restent bloqués tant qu'ils n'ont pas été essayés sur une vraie fiche : `STATUS_WRITES`) |
  | Nom, naissance | VPDive | non : écart signalé |
  | E-mail | aucun | non : il sert seulement à reconnaître la personne |

- **Reconnaître une Personne dans VPDive, dans cet ordre :** licence, puis e-mail, puis naissance avec un nom proche. Le nom seul ne fait que proposer.
- **Un seul écran** (`#adhesions`, admins, sur ordinateur), où **le tableau montre et les fenêtres corrigent**. Une ligne par Personne, un groupe de colonnes par information (Compte, Adhésion, Licence, Assurance, Brevets), une colonne par base dans chaque groupe (VPDive, HelloAsso, FFESSM), et un signe par case. Le titre d'un groupe ouvre sa fenêtre.
- **Le compte VPDive d'abord, en toutes lettres** (« Oui », « À relier », « À rattacher », « Compte de [parent] », « Aucun ») : sans compte, il n'y a rien à comparer, et le reste de la ligne est grisé. Seule exception : HelloAsso et la FFESSM qui se contredisent (licence payée jamais créée), car cela se règle sur Mon Club, compte ou pas. Les lignes à relier ou à rattacher viennent en premier, les lignes sans compte en dernier.
- **Les fenêtres ont toutes la même forme** : un tableau aux mêmes colonnes (case à cocher, Personne, VPDive, HelloAsso, FFESSM, À faire, action) et les sections dans le même ordre : à mettre à jour dans VPDive (avant → après), à relier, en attente de rattachement, à régler ailleurs, en attente d'inscription, puis « Reliés à la main » et « Ignorés », repliés.
- **Le chiffre d'un titre est le nombre de personnes à traiter dans sa fenêtre.** Ni les écarts ignorés ni les liens faits à la main n'y comptent.
- **Écarté** : un bloc de colonnes par base, sans colonne VPDive (deux colonnes Assurance, et on ne voyait pas où manquait la personne) ; des boutons ou des phrases dans les lignes (ils déforment le tableau).
- **Aucune saisie libre** : une liste là où il y a un choix (assurance, niveau VPDive d'un brevet), sinon la valeur est fixe.
- **Noté sur la saison dans VPDive sans adhésion HelloAsso** : la saison se retire et la fiche passe Invité, jamais coché d'avance, avec confirmation. Ces comptes viennent de l'export VPDive.
- **Sans compte VPDive** : la personne compte dans « À faire » (groupe Compte) tant qu'un admin ne l'a pas reliée, rattachée ou ignorée. « Ignorer » vaut pour la saison, et l'écart revient si un compte qui lui ressemble apparaît. L'inscription se fait dans VPDive (ticket #41) : Gabian n'a pas de comptes à lui.
- **Enfant sans fiche dont un parent a un compte** : un admin le rattache au compte du parent, et c'est terminé (« Compte de [parent] ») ; on ne lui demande pas de fiche. Le cas courant est l'inverse : l'enfant a le compte et le parent paie. Le payeur HelloAsso s'affiche alors entre parenthèses après le nom, « Jean Dupont (Michel Dupont) ».
- **HelloAsso et la FFESSM se contredisent sur l'assurance** : celle de la FFESSM est écrite dans VPDive, et la contradiction va dans À régler ailleurs.
- **Un adhérent sans licence payée au club est licencié « Autre club »** : c'est normal, et son numéro ne se compare pas (en attendant l'API FFESSM). On signale l'inverse : une licence payée sur HelloAsso, ni dans l'export FFESSM, ni valable pour la saison sur la fiche. C'est un oubli : la licence est à créer sur Mon Club.
- **Un e-mail différent n'est pas un écart à lui seul** ; il n'est dit qu'avec un nom ou une naissance qui diffère.
- **Brevets** : l'export FFESSM ne dit que ceux passés au club sur sa période. Sans brevet dans l'export, la case FFESSM dit « hors export » et la case VPDive montre les niveaux de la fiche, sans juger : un niveau ancien, passé ailleurs ou d'une autre fédération (ANMP…) n'y sera jamais. Il n'y a d'écart que pour un brevet de l'export absent de la fiche.
- **Saison en cours seulement.** Pas d'annulation automatique : le journal garde la fiche d'avant chaque écriture.

## Conséquences

- Pas de base de données de membres en plus : une synchro en tâche de fond demanderait de garder sur le serveur les identifiants d'un compte VPDive. Les données VPDive sont lues à l'ouverture, avec la session de l'admin.
- Les liens choisis à la main ne s'effacent plus d'une saison à l'autre.
