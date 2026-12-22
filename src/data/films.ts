/**
 * Automobilių stiklų tamsinimo plėvelių pavyzdžiai.
 * „Tamsumas“ – kiek plėvelė patamsina stiklą (100 % – tamsumas ≈ kiek šviesos praleidžia).
 * Nuotraukos – src/assets/pleveles/<aplankas>/
 */
export type FilmUse = 'galiniai' | 'priekiniai';

export interface Film {
  id: string;
  name: string;
  use: FilmUse;
  /** Tamsumas procentais; serijai – keli variantai */
  darkness: number[];
  /** Apytikslis bendras tamsumas kartu su gamykliniu stiklu (jei skiriasi nuo plėvelės tamsumo) */
  withGlass?: number;
  tone: string;
  text: string;
  folder: string;
}

export const films: Film[] = [
  // ---- Galiniams langams
  {
    id: 'onyx-15',
    name: 'ONYX 15',
    use: 'galiniai',
    darkness: [85],
    tone: 'Grafito spalva',
    text: 'Tamsi grafito atspalvio plėvelė galiniams langams – daug privatumo, salone mažiau saulės ir akinimo.',
    folder: 'pleveles/onyx-15',
  },
  {
    id: 'select',
    name: 'Solar Screen Select',
    use: 'galiniai',
    darkness: [55, 65, 75, 85, 95],
    tone: 'Neutralus juodas atspalvis',
    text: 'Plėvelių serija, kurioje galite pasirinkti norimą tamsumą – nuo lengvo atspalvio iki visiško privatumo.',
    folder: 'pleveles/select',
  },
  // ---- Priekiniams langams (leidžiama patamsinti iki 30 %)
  {
    id: 'panthera-230c',
    name: 'Panthera 230 C',
    use: 'priekiniai',
    darkness: [30],
    withGlass: 45,
    tone: 'Lengvas neutralus atspalvis',
    text: 'Tamsiausia plėvelė priekiniams langams – vienodas vaizdas su tamsintais galiniais langais. Kartu su stiklu gaunasi apie 45 % – viršija 30 % ribą.',
    folder: 'pleveles/panthera-230c',
  },
  {
    id: 'spectra-15c',
    name: 'Spectra 15 C',
    use: 'priekiniai',
    darkness: [15],
    withGlass: 30,
    tone: 'Beveik nematoma',
    text: 'Skaidri plėvelė priekiniams langams – mažiau karščio ir akinimo, o išvaizda lieka kaip gamyklinė.',
    folder: 'pleveles/spectra-15c',
  },
  {
    id: 'sk-20',
    name: 'SK 20',
    use: 'priekiniai',
    darkness: [20],
    withGlass: 35,
    tone: 'Chameleono efektas – melsvas, violetinis',
    text: 'Plėvelė, kurios atspalvis keičiasi priklausomai nuo kampo ir šviesos – automobilis išsiskiria iš kitų. Kartu su stiklu gaunasi apie 35 % – viršija 30 % ribą.',
    folder: 'pleveles/sk-20',
  },
  {
    id: 'ultravision-ms93c',
    name: 'Ultra Vision MS93C',
    use: 'priekiniai',
    darkness: [15],
    withGlass: 30,
    tone: 'Melsvas atspalvis, aterminė',
    text: 'Aterminė plėvelė priekiniam stiklui ir šoniniams langams – atspindi dalį saulės šilumos, matomumas išlieka geras.',
    folder: 'pleveles/ultravision-ms93c',
  },
  {
    id: 'purple-13',
    name: 'Purple 13',
    use: 'priekiniai',
    darkness: [13],
    withGlass: 30,
    tone: 'Chameleono efektas – violetinis, rausvas',
    text: 'Saulės apsaugos plėvelė su violetiniu chameleono efektu – priekiniame stikle žaidžia rausvi, violetiniai ir žalsvi atspalviai, salone mažiau karščio ir akinimo.',
    folder: 'pleveles/purple-13',
  },
  {
    id: 'red-12',
    name: 'Red 12',
    use: 'priekiniai',
    darkness: [12],
    withGlass: 30,
    tone: 'Chameleono efektas – rausvas, auksinis',
    text: 'Ryškaus chameleono efekto plėvelė su šiltu rausvu atspalviu – saulėje mirguliuoja skirtingomis spalvomis.',
    folder: 'pleveles/red-12',
  },
];

export const filmUseLabels: Record<FilmUse, { title: string; note: string }> = {
  galiniai: {
    title: 'Galiniams langams',
    note: 'Galinius šoninius langus ir galinį stiklą galima tamsinti laisvai – rinkitės pagal norimą privatumą.',
  },
  priekiniai: {
    title: 'Priekiniams langams',
    note: 'Priekinį stiklą ir priekinius šoninius langus leidžiama patamsinti ne daugiau kaip 30 %, skaičiuojant kartu su pačiu stiklu. Maždaug tiek gaunasi su 15 % plėvele, tačiau priklausomai nuo automobilio rezultatas gali atitikti normą arba ją viršyti.',
  },
};
