const MAX = { image: 2048, href: 2048, text: 900 };

/**
 * Editor definition for a list a section holds besides its main `items`. A list of plain values (photo addresses,
 * amounts) is shown in the admin as rows with one field, named by `plain`, and stored as the plain values.
 */
export function extraList(key, label, values, { plain, addLabel = "Add item", canAdd = true, max = 16, required = [] } = {}) {
  const names = plain ? [plain] : [...new Set(values.flatMap((value) => Object.keys(value)))];
  return {
    key,
    label,
    addLabel,
    canAdd,
    min: canAdd ? 1 : values.length,
    max: canAdd ? Math.max(max, values.length) : values.length,
    ...(plain && { plain: typeof values[0] === "number" ? "number" : "text" }),
    fields: names.map((name) => ({ key: name, max: MAX[name] ?? 350, ...((plain || required.includes(name)) && { required: true }) })),
  };
}
