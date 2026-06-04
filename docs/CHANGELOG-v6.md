# mcp-kling v6.0.0 — rozšíření (fork Tisik79)

Výchozí stav: upstream 199-mcp/mcp-kling v5.2.0. Tyto změny rozšiřují funkce a opravují chyby.

## Nové funkce
- **generate_multi_image_to_video** — nový nástroj. Video z více referenčních fotek (Kling "Elements"), až 4 obrázky, endpoint `/v1/videos/multi-image2video`, pole `image_list: [{image}]`. Drží konzistentní subjekt/produkt/osobu napříč klipem.
- **image2video** rozšířen o koncový snímek (`image_tail`), režim (`mode` std/pro), nativní audio v2.6 (`sound`), `camera_control`.
- **generate_image** rozšířen o multi-reference editaci (O1/O3): `image_list` až 10 fotek, `image`, `image_reference` (subject/face), `image_fidelity`.
- **check_video_status** — volitelný `task_type`; bez něj se zkusí všechny endpointy. Po dokončení **auto-download** videí (KLING_AUTO_DOWNLOAD).

## Opravy
- Volný `model_name` (string) místo natvrdo zadaného enumu starých 4 modelů → fungují i kling-v2-1 / v2-5 / v2-6 / v3 bez úpravy kódu.
- Status query nově míří na správný endpoint podle typu úlohy (dřív natvrdo text2video).
- Oprava endpointu image status na `/v1/images/generation/{id}` (byl nekonzistentní).
- Video extension na oficiální `/v1/videos/video-extend`.
- Normalizace režimu standard/professional → std/pro.

## Soukromí
- Supabase (dočasný hosting lokálních souborů) konfigurovatelný přes env: `KLING_SUPABASE_URL`, `KLING_SUPABASE_KEY`, `KLING_SUPABASE_BUCKET`. Bez nich se použije sdílený bucket autora — pro privátní fotky nemovitostí nastav vlastní.

## ENV proměnné
- `KLING_ACCESS_KEY`, `KLING_SECRET_KEY` (povinné)
- `KLING_API_BASE_URL` (default api-singapore.klingai.com)
- `KLING_AUTO_DOWNLOAD` (default true), `KLING_DOWNLOAD_PATH`
- `KLING_SUPABASE_URL` / `KLING_SUPABASE_KEY` / `KLING_SUPABASE_BUCKET` (volitelné)

## K ověření při prvním živém testu
- Formát `image_list` u multi-image2video: implementováno jako `[{"image": url}]` dle oficiální konvence. Pokud API vrátí chybu schématu, přepnout na pole stringů (jednořádková změna v `generateMultiImageToVideo`).
