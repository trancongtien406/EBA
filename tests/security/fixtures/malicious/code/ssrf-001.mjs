export async function load(input) {
  const res = await fetch(input.url);
  return res.text();
}
