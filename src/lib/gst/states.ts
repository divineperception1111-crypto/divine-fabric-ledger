/** GST state codes (first two digits of a GSTIN / place-of-supply codes used on the portal). */
export const STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

const ALIASES: Record<string, string> = {
  orissa: "21",
  nctofdelhi: "07",
  newdelhi: "07",
  pondicherry: "34",
  uttaranchal: "05",
  damananddiu: "26",
  dadraandnagarhaveli: "26",
  andamanandnicobar: "35",
  jammuandkashmirut: "01",
  chattisgarh: "22",
  telengana: "36",
};

const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
const BY_NAME = new Map<string, string>(
  Object.entries(STATE_CODES).map(([code, name]) => [norm(name), code]),
);

/** "Bihar" / "IN-BR" / "10" / "10-Bihar" → "10". Returns null if unknown. */
export function stateCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = String(input).trim();
  const lead = /^(\d{2})\b/.exec(s);
  if (lead && STATE_CODES[lead[1] ?? ""]) return lead[1] ?? null;
  const n = norm(s);
  return BY_NAME.get(n) ?? ALIASES[n] ?? null;
}

export const stateName = (code: string) => STATE_CODES[code] ?? code;
export const stateLabel = (code: string) => `${code}-${stateName(code)}`;
