/**
 * Contato do Grana — fonte única do número e da mensagem do WhatsApp.
 * Para trocar o número ou o texto, edite só aqui.
 */

/** Número em formato internacional, só dígitos (DDI + DDD + número). */
export const WHATSAPP_NUMBER = "5548996207844";

export const WHATSAPP_MESSAGE = "Quero saber mais sobre o Grana";

/** Link wa.me com a mensagem pré-preenchida. */
export function whatsappContactUrl(
  number: string = WHATSAPP_NUMBER,
  message: string = WHATSAPP_MESSAGE,
): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
