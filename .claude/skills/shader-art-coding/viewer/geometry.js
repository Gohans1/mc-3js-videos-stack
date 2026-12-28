// The Blood code of blood/shader_geometry/geometry.blood, as WebAssembly. Arrays cross by copy and come back as it left them.
const wasm = (await WebAssembly.instantiateStreaming(fetch('data:application/wasm;base64,' + document.getElementById('geometry').textContent))).instance.exports;

function geometry(name, ...args) {
    const lent = [], passed = args.flatMap(arg => {
        if (!ArrayBuffer.isView(arg)) return arg;
        const at = wasm.blood_alloc(arg.byteLength, arg.BYTES_PER_ELEMENT);
        new Uint8Array(wasm.memory.buffer, at, arg.byteLength).set(new Uint8Array(arg.buffer, arg.byteOffset, arg.byteLength));
        lent.push([arg, at]);
        return [at, arg.length];
    });
    const result = wasm[name](...passed);
    for (const [arg, at] of lent) {
        arg.set(new arg.constructor(wasm.memory.buffer, at, arg.length));
        wasm.blood_free(at, arg.byteLength);
    }
    return result;
}
