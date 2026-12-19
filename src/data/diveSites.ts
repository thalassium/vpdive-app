/**
 * Les sites de plongée en 3D. Le relief vient de Litto3D® PACA 2015 (Shom/IGN, lidar à 1 m,
 * Licence Ouverte 2.0), préparé par `npm run sites:build` dans public/sites/<id>/.
 *
 * Positions en WGS84. Aucune position inventée : bouées et points d'intérêt ne sont ajoutés
 * qu'avec une source sûre (document officiel, relevé du club).
 */

export interface DiveMarker {
  /** Libellé court affiché sur la scène. */
  label: string;
  lat: number;
  lon: number;
  kind: 'buoy' | 'poi';
}

export interface DiveSite {
  id: string;
  name: string;
  /** Centre de la scène : le point du site. */
  lat: number;
  lon: number;
  markers: DiveMarker[];
  /** Côté du carré modélisé, en mètres (puissance de 2) : 512 par défaut. */
  extent?: number;
}

export const DIVE_SITES: DiveSite[] = [
  {
    id: 'moyades',
    name: 'Les Moyades',
    lat: 43.1773836,
    lon: 5.3701986,
    // Bouées d'amarrage de la Ville de Marseille (fiche « Sites de plongée – Mouillages écologiques ») :
    // une bouée de surface à l'année, trois saisonnières (en surface de mai à octobre).
    markers: [
      { label: "À l'année", lat: 43.1766667, lon: 5.3712, kind: 'buoy' }, // 43°10.600' N / 5°22.272' E
      { label: 'Saisonnière sud', lat: 43.1767833, lon: 5.37085, kind: 'buoy' }, // 43°10.607' N / 5°22.251' E
      { label: 'Saisonnière nord', lat: 43.17735, lon: 5.3706167, kind: 'buoy' }, // 43°10.641' N / 5°22.237' E
      { label: 'Saisonnière ouest', lat: 43.17765, lon: 5.3681333, kind: 'buoy' }, // 43°10.659' N / 5°22.088' E
    ],
  },
  {
    id: 'tiboulen',
    name: 'Tiboulen du Frioul',
    // 1 km : le tombant nord-ouest et les lignes −40/−50 autour de l'îlot.
    extent: 1024,
    lat: 43.2802,
    lon: 5.2864,
    // Bouées de surface de la Ville de Marseille (même fiche), au nord-ouest de l'îlot.
    markers: [
      { label: 'Ouest', lat: 43.2798667, lon: 5.2852833, kind: 'buoy' }, // 43°16.792' N / 5°17.117' E
      { label: 'Centre', lat: 43.28035, lon: 5.2865833, kind: 'buoy' }, // 43°16.821' N / 5°17.195' E
      { label: 'Sud-est', lat: 43.2801833, lon: 5.2869167, kind: 'buoy' }, // 43°16.811' N / 5°17.215' E
      { label: 'Est', lat: 43.2805167, lon: 5.2873, kind: 'buoy' }, // 43°16.831' N / 5°17.238' E
    ],
  },
  {
    id: 'pierre-a-joseph',
    name: 'Pierre à Joseph',
    // 1 km : le sud de l'île de Plane, avec les Arches de Plane et la Grotte à Pérez voisines.
    extent: 1024,
    lat: 43.1856167,
    lon: 5.3904222,
    // Bouées de la Ville de Marseille (même fiche) : deux saisonnières, une de surface.
    markers: [
      { label: 'Saisonnière ouest', lat: 43.1853, lon: 5.3898, kind: 'buoy' }, // 43°11.118' N / 5°23.388' E
      { label: 'Saisonnière est', lat: 43.1858667, lon: 5.39105, kind: 'buoy' }, // 43°11.152' N / 5°23.463' E
      { label: 'Surface', lat: 43.1856833, lon: 5.3904167, kind: 'buoy' }, // 43°11.141' N / 5°23.425' E
    ],
  },
];

export const LITTO3D_CREDIT = 'Relief : Shom/IGN — Litto3D® PACA 2015';
