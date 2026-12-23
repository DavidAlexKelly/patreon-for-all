/*
 * Stands in for Stripe's browser code, which these tests can't reach. The card
 * number typed decides what happens, using the same numbers as Stripe's test cards.
 */
export const fakeStripeJs = (fake: string) => `
window.Stripe = function (key) {
  const cards = { "4242424242424242": "ok", "4000000000000002": "declined", "4000002760003184": "3ds", "4000000000000341": "later_declined" };
  return {
    elements(options) {
      window.shown = { ...options };
      let box, on = {};
      const el = { on: (n, f) => { on[n] = f; }, destroy: () => { if (box) box.innerHTML = ""; }, mount(node) { box = node; node.innerHTML = '<label>Card number<input data-card style="border:2px solid;display:block;width:100%"></label>'; setTimeout(() => on.ready && on.ready(), 50); } };
      return { create: () => el, getElement: () => el, update: (o) => Object.assign(window.shown, o),
        submit: async () => (box.querySelector("input").value ? {} : { error: { message: "Your card number is incomplete." } }), box: () => box };
    },
    createConfirmationToken: async ({ elements }) => ({ confirmationToken: { id: "ctoken_" + (cards[elements.box().querySelector("input").value.replace(/ /g, "")] || "declined") + "-" + Math.random() } }),
    handleNextAction: ({ clientSecret }) => new Promise((done) => {
      const d = document.createElement("dialog");
      d.innerHTML = "<p>Your bank</p><button>Approve</button><button>Refuse</button>";
      document.body.append(d); d.showModal();
      d.onclick = async (e) => {
        if (e.target.tagName !== "BUTTON") return;
        const yes = e.target.textContent === "Approve";
        await fetch("${fake}/_test/approve/" + encodeURIComponent(clientSecret) + (yes ? "" : "/no"));
        d.remove(); done(yes ? {} : { error: { message: "no" } });
      };
    }),
  };
};
window.Stripe.version = "endive";
`;
