export default defineNuxtPlugin(() => {
  const { revalidate } = useVenues();
  const check = () => {
    if (!document.hidden) revalidate();
  };
  setInterval(check, 60_000);
  document.addEventListener("visibilitychange", check);
});