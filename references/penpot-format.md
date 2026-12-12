# Penpot v3 file format: what the importer actually requires

Verified by importing generated files into a Penpot 2.18.7 backend (`import-binfile`) and reading the validation explanation from the backend log. Public docs: <https://help.penpot.app/technical-guide/developer/data-model/penpot-file-format/>. Source of truth: `backend/src/app/binfile/v3.clj` and `common/src/app/common/types/*.cljc` in <https://github.com/penpot/penpot>.

## Archive layout (ZIP)

```
manifest.json                                  {type:"penpot/export-files", version:1, files:[{id,name,features}], relations:[]}
files/<file-id>.json                           file metadata (no pages, no data)
files/<file-id>/pages/<page-id>.json           {id,name,index,background}
files/<file-id>/pages/<page-id>/<shape-id>.json  one shape per file, INCLUDING the root frame 00000000-0000-0000-0000-000000000000
files/<file-id>/colors/<id>.json               library colour {id,name,path,color,opacity}
files/<file-id>/typographies/<id>.json         library typography {id,name,path,fontId,fontFamily,fontVariantId,fontSize,fontWeight,fontStyle,lineHeight,letterSpacing,textTransform}
files/<file-id>/media/*, objects/*             only when images are used (not produced by this skill)
```

All keys are written camelCase and read back as kebab-case.

## Things the public docs get wrong or omit

| Symptom | Cause | Fix |
|---|---|---|
| "invalid file data" at `migrations.cljc:81`, explanation lists `:transform 0 :schema ...matrix/matrix :value [1 0 0 1 0 0]` | `transform` and `transformInverse` must be matrix **objects** | `{"a":1,"b":0,"c":0,"d":1,"e":0,"f":0}` |
| "invalid file data" with an empty `migrations` list | with `migrations: []` the importer applies **every** migration to your data, then validates | list every available migration name (`scripts/migrations.json`) so none re-run |
| multipart import returns `params-validation` | form field names are kebab-case | `project-id`, not `projectId`; omit `version` (an int cannot be sent as a form string) |
| `get-file` returns `feature-not-supported` | the client must declare the file's features; the backend adds `design-tokens/v1` and `variants/v1` on import | pass them in `features` |

`files/<id>.json` needs: `id, name, revn, version (data version, 67 on 2.18), createdAt, modifiedAt, features, migrations`. Keep `features` minimal (`components/v2`, `layout/grid`) so no binary data formats are required.

## Shapes

Required on every shape: `id, name, type, selrect{x,y,width,height,x1,y1,x2,y2}, points[4], transform, transformInverse, parentId, frameId` plus `x, y, width, height`. Top-level boards have `parentId = frameId = 00000000-...`; children have `parentId = frameId = <board id>` (this skill nests one level only). Boards list children in `shapes[]` (paint order, first = bottom).

Fills: `{"fillColor":"#RRGGBB","fillOpacity":1,"fillColorRefId":"<colour id>","fillColorRefFile":"<file id>"}`. Strokes: `strokeColor, strokeOpacity, strokeStyle:"solid", strokeWidth, strokeAlignment:"inner"|"center"|"outer"` + `strokeColorRefId/File`. Corner radii: `r1..r4`.

Text: `growType` (`fixed`|`auto-width`|`auto-height`) and `content`:

```json
{"type":"root","vAlign":"top","children":[{"type":"paragraph-set","children":[
  {"type":"paragraph", "<style>": "...", "children":[{"text":"Hello", "<style>": "..."}]}]}]}
```

`<style>` = `fontId, fontFamily, fontVariantId, fontSize (string), fontWeight (string), fontStyle, lineHeight, letterSpacing, textTransform, textAlign, textDecoration, textDirection, fills[], typographyRefId, typographyRefFile`. Built-in font: `sourcesanspro`. Google fonts: `gfont-inter` / `Inter`, variant ids `regular`, `500`, `600`, `700`, `italic`.

`positionData` (pre-computed glyph layout) is optional; without it Penpot lays text out itself on first render or edit.

## Upgrading to a newer Penpot

1. Regenerate `scripts/migrations.json`: every `(defmethod migrate-data "<name>"` in `common/src/app/common/files/migrations.cljc` at the target tag.
2. Check `common/src/app/common/files/defaults.cljc` for `version` and update `DATA_VERSION` in `build_penpot.py`.
3. Run `PENPOT_VERSION=<x.y> scripts/verify_import.sh file.penpot`.
