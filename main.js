// Nyelvváltó: a kijelölés a fejléc data-lang attribútumán áll, a sötét
// tömb CSS-sel csúszik a választott fél mögé. A lap szövege még magyar.
(function () {
    var header = document.querySelector(".site-header");
    if (!header) return;
    var buttons = Array.prototype.slice.call(header.querySelectorAll(".lang-btn"));

    buttons.forEach(function (btn) {
        btn.addEventListener("click", function () {
            var lang = btn.getAttribute("data-lang");
            header.setAttribute("data-lang", lang);
            buttons.forEach(function (b) {
                b.setAttribute("aria-pressed", b === btn ? "true" : "false");
            });
        });
    });
})();
