// The link works even if JavaScript or the version request is unavailable.
fetch('/updates/beta/latest.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : null)
  .then(meta => {
    if (meta?.packageName !== 'dev.austai.campus' || !Number.isSafeInteger(meta.size)
        || meta.size <= 0 || !/^\d+\.\d+\.\d+-beta\.\d+$/.test(meta.versionName)) return;
    const size = (meta.size / 1048576).toFixed(1);
    document.querySelector('#version').textContent = 'v' + meta.versionName + '  ·  ' + size + ' MiB  ·  APK';
  })
  .catch(() => { /* Keep the generic package label. */ });

const poster = document.querySelector('.poster');
const video = document.querySelector('video');
const closeFilm = document.querySelector('.close');
function showCover() {
  video.pause();
  video.hidden = closeFilm.hidden = true;
  poster.hidden = false;
  poster.focus({ preventScroll: true });
}
poster.addEventListener('click', event => {
  event.preventDefault();
  if (!video.src) video.src = poster.href;
  poster.hidden = true;
  video.hidden = closeFilm.hidden = false;
  video.focus({ preventScroll: true });
  video.play().catch(() => {
    if (video.error && !video.hidden) showCover();
  });
});
closeFilm.addEventListener('click', showCover);
video.addEventListener('ended', showCover);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !video.hidden && !document.fullscreenElement) showCover();
});
if (/MicroMessenger|QQ\//i.test(navigator.userAgent)) {
  document.querySelector('#browser-tip').hidden = false;
}
