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
  /** Paquet Litto3D PACA 2015 (5 × 5 km, nommé en km Lambert-93) qui couvre le site. */
  litto3dPack: string;
  markers: DiveMarker[];
}

export const DIVE_SITES: DiveSite[] = [
  {
    id: 'moyades',
    name: 'Les Moyades',
    lat: 43.1773836,
    lon: 5.3701986,
    litto3dPack: '0890_6235',
    // Bouées d'amarrage de la Ville de Marseille (fiche « Sites de plongée – Mouillages écologiques ») :
    // une bouée de surface à l'année, trois saisonnières (en surface de mai à octobre).
    markers: [
      { label: "À l'année", lat: 43.1766667, lon: 5.3712, kind: 'buoy' }, // 43°10.600' N / 5°22.272' E
      { label: 'Saisonnière sud', lat: 43.1767833, lon: 5.37085, kind: 'buoy' }, // 43°10.607' N / 5°22.251' E
      { label: 'Saisonnière nord', lat: 43.17735, lon: 5.3706167, kind: 'buoy' }, // 43°10.641' N / 5°22.237' E
      { label: 'Saisonnière ouest', lat: 43.17765, lon: 5.3681333, kind: 'buoy' }, // 43°10.659' N / 5°22.088' E
    ],
  },
];

export const LITTO3D_CREDIT = 'Relief : Shom/IGN — Litto3D® PACA 2015';
