/**
 * Parduotuvė – kūrimo metu (Astro). Kategorijos, prekių sąrašai, katalogas serveriui.
 * Nustatymai (pristatymas, rekvizitai) – src/data/parduotuve.json, keičiami per /admin.
 */
import { getCollection, type CollectionEntry } from 'astro:content';
import { getImage } from 'astro:assets';
import { features, site } from '@/config/site';
import settings from '@/data/parduotuve.json';
import { CURRENCY, slugify, toCents, type Catalog, type CatalogItem, type DeliveryOption, type DeliveryType } from '@/lib/shop-core';

export type Product = CollectionEntry<'produktai'>;

export const shopCategories = [
  {
    slug: 'pleveles',
    name: 'Plėvelės',
    title: 'Plėvelės',
    description: 'Tamsinimo, spalvotos ir skaidrios apsauginės plėvelės automobilio žibintams. Patarsime, kaip pasirinkti.',
  },
  {
    slug: 'irankiai',
    name: 'Įrankiai',
    title: 'Įrankiai plėvelėms ir lipdukams',
    description: 'Brauklės, peiliai, ardymo ir kiti įrankiai plėvelėms klijuoti ir lipdukams gaminti. Pasirinkite, ko ieškote.',
  },
] as const;

/**
 * Subkategorijos (laukas `group`), suskirstytos pagal įrankio rūšį. Kiekviena turi savo puslapį /parduotuve/<kategorija>/<slug>.
 * Rodomos tik tos, kuriose yra prekių; prekės be grupės – „Kitos prekės“.
 * Nauja subkategorija: čia + src/content.config.ts (`group`) + public/admin/config.yml.
 */
export const shopGroups = [
  {
    slug: 'zibintu-pleveles',
    category: 'pleveles',
    name: 'Žibintų plėvelės',
    description: 'Tamsinimo, spalvotos ir skaidrios apsauginės plėvelės automobilio žibintams.',
  },
  {
    slug: 'automobilio-stiklams',
    category: 'pleveles',
    name: 'Automobilio stiklų plėvelės',
    description: 'Tamsinimo plėvelės automobilio stiklams.',
  },
  {
    slug: 'langams',
    category: 'pleveles',
    name: 'Langų plėvelės',
    description: 'Plėvelės namų ir biurų langams.',
  },
  {
    slug: 'braukles',
    category: 'irankiai',
    name: 'Brauklės ir mentelės',
    description: 'Plėvelei prispausti ir vandeniui iš po jos išstumti. Kietos, minkštos, su veltiniu ir gumine briauna.',
  },
  {
    slug: 'uzkisimo-irankiai',
    category: 'irankiai',
    name: 'Plėvelės užkišimo įrankiai',
    description: 'Plėvelės kraštui užkišti už gumų, į tarpus ir kampus.',
  },
  {
    slug: 'vandens-brauktukai',
    category: 'irankiai',
    name: 'Vandens brauktukai',
    description: 'Vandeniui nuo stiklo ir kėbulo nubraukti. Guminiai ir silikoniniai brauktukai, atsarginė guma.',
  },
  {
    slug: 'peiliai',
    category: 'irankiai',
    name: 'Peiliai ir pjovimas',
    description: 'Peiliai, geležtės, pjovikliai ir kreiptuvai plėvelei lygiai nupjauti.',
  },
  {
    slug: 'grandikliai',
    category: 'irankiai',
    name: 'Grandikliai ir klijų nuėmimas',
    description: 'Senai plėvelei, lipdukams ir klijų likučiams nuimti.',
  },
  {
    slug: 'ardymo-irankiai',
    category: 'irankiai',
    name: 'Ardymo įrankiai',
    description: 'Apdailai, segtukams, ženkliukams ir žibintams nuimti.',
  },
  {
    slug: 'purkstuvai-ir-valymas',
    category: 'irankiai',
    name: 'Purkštuvai ir valymas',
    description: 'Paviršiui sudrėkinti, nuvalyti ir nusausinti prieš klijuojant.',
  },
  {
    slug: 'dengimas',
    category: 'irankiai',
    name: 'Dengimo juostos ir plėvelės',
    description: 'Kėbului, apdailai ir salonui uždengti darbo metu.',
  },
  {
    slug: 'lipduku-irankiai',
    category: 'irankiai',
    name: 'Lipdukų gamybos įrankiai',
    description: 'Lipdukams pjauti, plėvelei nurinkti, matuoti ir perkelti.',
  },
  {
    slug: 'rinkiniai',
    category: 'irankiai',
    name: 'Įrankių rinkiniai',
    description: 'Viskas vienoje vietoje plėvelei klijuoti.',
  },
  {
    slug: 'priedai',
    category: 'irankiai',
    name: 'Pirštinės, magnetai ir priedai',
    description: 'Smulkūs pagalbininkai patogesniam darbui.',
  },
] as const satisfies readonly {
  slug: string;
  category: (typeof shopCategories)[number]['slug'];
  name: string;
  description: string;
}[];

export interface ProductGroup {
  slug: string;
  name: string;
  description: string;
  url: string;
  products: Product[];
}

/** Kategorijos subkategorijos su prekėmis (sąrašo eilės tvarka); prekės be grupės – gale, „Kitos prekės“ */
export function groupsOf(category: string, products: Product[]): ProductGroup[] {
  const own = products.filter((p) => p.data.category === category);
  const groups = shopGroups.filter((g) => g.category === category);
  const rest = own.filter((p) => !groups.some((g) => g.slug === p.data.group));
  return [
    ...groups.map((g) => ({
      slug: g.slug as string,
      name: g.name as string,
      description: g.description as string,
      products: own.filter((p) => p.data.group === g.slug),
    })),
    {
      slug: 'kitos',
      name: 'Kitos prekės',
      description: 'Kitos parduotuvės prekės.',
      products: rest,
    },
  ]
    .filter((g) => g.products.length > 0)
    .map((g) => ({ ...g, url: `${categoryUrl(category)}/${g.slug}` }));
}

/** „1 prekė“, „4 prekės“, „15 prekių“ */
export function productCount(n: number): string {
  const teen = n % 100 > 10 && n % 100 < 20;
  return `${n} ${teen || n % 10 === 0 ? 'prekių' : n % 10 === 1 ? 'prekė' : 'prekės'}`;
}

export type CategorySlug = (typeof shopCategories)[number]['slug'];
export const categoryBySlug = (slug: string) => shopCategories.find((c) => c.slug === slug);

export const shopUrl = '/parduotuve';
export const categoryUrl = (slug: string) => `${shopUrl}/${slug}`;
export const productUrl = (p: Product) => `${shopUrl}/${p.data.category}/${p.id}`;

/** Paskelbtos prekės (be juodraščių), surikiuotos */
export async function getProducts(category?: string): Promise<Product[]> {
  if (!features.shop) return [];
  const all = await getCollection('produktai', ({ data }) => !data.draft && (!category || data.category === category));
  return all.sort((a, b) => a.data.order - b.data.order || a.data.title.localeCompare(b.data.title, 'lt'));
}

/** Ar rodyti parduotuvę meniu (įjungta ir yra bent viena prekė) */
export async function shopVisible() {
  return features.shop && (await getProducts()).length > 0;
}

/** Kainų intervalas su variantais (eurais) */
export function priceRange(p: Product): { min: number; max: number } {
  const prices = p.data.variants.length ? p.data.variants.map((v) => v.price ?? p.data.price) : [p.data.price];
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** Ar prekė siunčiama tiesiai iš tiekėjo (dropshipping). Nenustatyta – taip, jei įrašyta tiekėjo nuoroda */
export const isDropship = (p: Product) => p.data.dropship ?? Boolean(p.data.source);

const supplierDelivery = (settings as { dropship?: { name?: string; price?: number; note?: string } }).dropship;

export const deliveryOptions: DeliveryOption[] = [
  ...settings.delivery.map((d) => ({
    id: slugify(d.name),
    name: d.name,
    type: d.type as DeliveryType,
    price: toCents(d.price),
    note: d.note || undefined,
  })),
  // Pristatymas iš tiekėjo sandėlio (dropshipping prekėms) – visada į namų adresą
  ...(supplierDelivery?.name?.trim()
    ? [
        {
          id: `tiekejas-${slugify(supplierDelivery.name)}`,
          name: supplierDelivery.name.trim(),
          type: 'kurjeris' as DeliveryType,
          price: toCents(Number(supplierDelivery.price) || 0),
          note: supplierDelivery.note?.trim() || undefined,
          dropship: true,
        },
      ]
    : []),
];

/** Pristatymas iš tiekėjo (jei nustatytas) – rodomas tiekėjo prekių puslapiuose */
export const supplierDeliveryOption = deliveryOptions.find((d) => d.dropship);

export const shopSettings = settings;

/** Viešas katalogas serveriui ir krepšeliui (/parduotuve/katalogas.json) */
export async function buildCatalog(): Promise<Catalog> {
  const products = await getProducts();
  const items: CatalogItem[] = await Promise.all(
    products.map(async (p) => {
      const thumb = await getImage({
        src: p.data.images[0]!,
        width: 160,
        height: 160,
        fit: 'cover',
        format: 'webp',
      });
      return {
        id: p.id,
        category: p.data.category,
        title: p.data.title,
        url: productUrl(p),
        image: thumb.src,
        price: toCents(p.data.price),
        unit: p.data.unit,
        minQty: p.data.minQty,
        inStock: p.data.inStock,
        variants: p.data.variants.map((v) => ({
          name: v.name,
          price: toCents(v.price ?? p.data.price),
          inStock: v.inStock,
        })),
        ...(isDropship(p) && { dropship: true }),
      };
    }),
  );
  return {
    currency: CURRENCY,
    products: items,
    delivery: deliveryOptions,
    freeShippingFrom: toCents(settings.freeShippingFrom),
    payOnPickup: settings.payOnPickup,
    bank: settings.bank,
    seller: settings.seller,
    shop: {
      name: site.name,
      email: site.email,
      phone: site.phoneDisplay,
      url: site.url,
    },
  };
}
