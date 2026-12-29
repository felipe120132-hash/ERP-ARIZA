import type { Producto } from "@/types/schemas";
export type CatalogSort =
  | "personalizado"
  | "sku_asc"
  | "sku_desc"
  | "nombre_asc"
  | "nombre_desc"
  | "precio_asc"
  | "precio_desc"
  | "stock_desc"
  | "stock_asc";
export const CATALOG_SORT_OPTIONS: { value: CatalogSort; label: string }[] = [
  { value: "personalizado", label: "Orden personalizado" },
  { value: "sku_asc", label: "SKU (menor a mayor)" },
  { value: "sku_desc", label: "SKU (mayor a menor)" },
  { value: "nombre_asc", label: "Nombre (A–Z)" },
  { value: "nombre_desc", label: "Nombre (Z–A)" },
  { value: "precio_asc", label: "Precio: menor a mayor" },
  { value: "precio_desc", label: "Precio: mayor a menor" },
  { value: "stock_desc", label: "Stock: mayor a menor" },
  { value: "stock_asc", label: "Stock: menor a mayor" },
];
const validSorts = new Set<string>(CATALOG_SORT_OPTIONS.map((o) => o.value));
export function parseCatalogSort(value: string | null): CatalogSort {
  return value && validSorts.has(value)
    ? (value as CatalogSort)
    : "personalizado";
}
function compareSku(a: Producto, b: Producto) {
  return (
    a.sku.localeCompare(b.sku, "es", { numeric: true, sensitivity: "base" }) ||
    a.id.localeCompare(b.id)
  );
}
export function comparePersonalizado(a: Producto, b: Producto) {
  const oa = a.orden_catalogo ?? Number.POSITIVE_INFINITY;
  const ob = b.orden_catalogo ?? Number.POSITIVE_INFINITY;
  if (oa !== ob) return oa - ob;
  return compareSku(a, b);
}
export function sortProducts(
  products: Producto[],
  sort: CatalogSort,
  priceType: "tienda" | "distribuidor",
) {
  const getPrice = (product: Producto) =>
    priceType === "distribuidor"
      ? product.precio_distribuidor
      : product.precio_tienda;
  return [...products].sort((a, b) => {
    switch (sort) {
      case "sku_asc":
        return compareSku(a, b);
      case "sku_desc":
        return compareSku(b, a);
      case "nombre_asc":
        return (
          a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" }) ||
          compareSku(a, b)
        );
      case "nombre_desc":
        return (
          b.nombre.localeCompare(a.nombre, "es", { sensitivity: "base" }) ||
          compareSku(a, b)
        );
      case "precio_asc":
        return getPrice(a) - getPrice(b) || compareSku(a, b);
      case "precio_desc":
        return getPrice(b) - getPrice(a) || compareSku(a, b);
      case "stock_desc":
        return b.stock_actual - a.stock_actual || compareSku(a, b);
      case "stock_asc":
        return a.stock_actual - b.stock_actual || compareSku(a, b);
      case "personalizado":
      default:
        return comparePersonalizado(a, b);
    }
  });
}
export const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);
export const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
export function filterProducts(
  products: Producto[],
  search: string,
  category: string,
  origin: string,
) {
  const term = normalize(search.trim());
  return products.filter(
    (product) =>
      (category === "all" || product.categoria === category) &&
      (origin === "all" || (product.origen ?? "Sin especificar") === origin) &&
      normalize(`${product.nombre} ${product.sku}`).includes(term),
  );
}
