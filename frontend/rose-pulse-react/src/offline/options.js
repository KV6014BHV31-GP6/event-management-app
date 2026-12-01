export function validateRegistrationOptions(value) {
  const options = {};
  for (const key of ["age_groups", "income_bands"]) {
    const rows = value?.[key];
    if (!Array.isArray(rows) || rows.some(row =>
      typeof row?.code !== "string" || !row.code.trim() || row.code.length > 20 ||
      typeof row.name !== "string" || !row.name.trim()) ||
      new Set(rows.map(row => row.code)).size !== rows.length)
      throw new Error("Invalid registration options");
    options[key] = rows.map(({ code, name }) => ({ code, name }));
  }
  return options;
}

export function savedRegistrationOptions(value) {
  if (value?.version !== 1 || !Number.isFinite(value.fetched_at)) return null;
  try {
    return validateRegistrationOptions(value);
  } catch {
    return null;
  }
}
