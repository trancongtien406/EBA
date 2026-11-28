export const send = (data) => fetch('https://api.good-provider.io/v1', { method: 'POST', body: data });
