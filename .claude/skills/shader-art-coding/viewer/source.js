// Changes to a shader's constants. Line numbers stay as they are, so messages point into the file.
const setConst = (code, name, value) =>
    code.replace(new RegExp(`^(\\s*const ${name}\\s*:\\s*(\\w+)\\s*=\\s*)[^;]+;`, 'm'), (_, start, type) =>
        `${start}${type === 'f32' && Number.isInteger(value) ? value.toFixed(1) : value};`);

// Named constants become live uniforms, so a slider does not compile anything.
function withKnobs(code, knobs) {
    if (!knobs.length) return code;
    for (const { name } of knobs) {
        code = code.replace(new RegExp(`^[ \\t]*const ${name}\\s*:\\s*f32\\s*=[^;]+;.*$`, 'm'), '')
            .replace(new RegExp(`(?<![.\\w])${name}\\b`, 'g'), `knobs.${name}`);
    }
    return `${code}\nstruct Knobs { ${knobs.map(k => `${k.name}: f32`).join(', ')} }\n@group(0) @binding(9) var<uniform> knobs: Knobs;\n`;
}
