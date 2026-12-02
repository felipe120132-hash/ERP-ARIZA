import { supabase } from "./supabaseClient";
export async function obtenerImagenes(paths: string[]) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {} as Record<string, string>;
  const result: Record<string, string> = {};
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const { data, error } = await supabase.storage
      .from("productos-imagenes")
      .createSignedUrls(chunk, 3600);
    if (error || !data) continue;
    for (const item of data) {
      if (item.path && item.signedUrl) {
        result[item.path] = item.signedUrl;
      }
    }
  }
  return result;
}
