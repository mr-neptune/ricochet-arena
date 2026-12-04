// Sparring bot: sits still and never fires.
function makeBot(info) { return { tick() { return { move: 0, turn: 0, fire: false }; } }; }
