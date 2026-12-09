// WAHA drives a real WhatsApp account, so only listed chats may enter the CRM or
// receive a reply. An empty list allows nothing.
// shortcut: LID chats cannot be matched by phone number; add their `123@lid` id to the list.
export function wahaChatAllowed(chatId: string, list = process.env.WAHA_CHAT_ALLOWLIST ?? ''): boolean {
  return list.split(',').map(s => s.trim()).filter(Boolean).some(item =>
    item === chatId || (/^\+?\d+$/.test(item) && chatId === `${item.replace(/\D/g, '')}@c.us`))
}
