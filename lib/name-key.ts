/** How names are compared: the DM writes "The Rusty Tankard" one turn and "Rusty Tankard" the next. */
export const nameKey = (name: string) => name.trim().toLowerCase().replace(/^(the|an?)\s+/, "");
