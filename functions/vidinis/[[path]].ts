/** /vidinis/* – tik serverio reikmėms (tiekėjų sąrašas). Iš naršyklės nepasiekiama. */
export const onRequest = () => new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
