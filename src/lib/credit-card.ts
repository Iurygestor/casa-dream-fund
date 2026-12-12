import { z } from "zod";

// Empty digits are stored as NULL, not as an invalid empty string.
export const optionalCardDigits = z.string()
  .trim()
  .refine((value) => value === "" || /^[0-9]{4}$/.test(value), "Informe os 4 últimos dígitos ou deixe o campo vazio.")
  .transform((value) => value === "" ? null : value);