/**
 * @fileoverview
 * Handlers for various SB3 > UBP reserialization 
 * tasks, and vice-versa.
 */

const uid = require('../util/uid');
const {getOrderedExtendableValues, getIfBranches} = require('../util/extendable-arguments');

const isMenuIndex = value => Number.isSafeInteger(Number(value)) && Number(value) >= 1;
const indexFields = new Map([
    ['math_number', 'NUM'], ['math_whole_number', 'NUM'], ['math_integer', 'NUM'],
    ['math_positive_number', 'NUM'], ['text', 'TEXT']
]);

const operators = new Map([
    ['operator_join', {native: 'string_join_extends', scratch: 'STRING', prefix: 'TEXT'}],
    ...['add', 'subtract', 'multiply', 'divide'].map(op =>
        [`operator_${op}`, {native: `operator_${op}_extends`, scratch: 'NUM', prefix: 'NUM'}]),
    ...['and', 'or'].map(op =>
        [`operator_${op}`, {native: `operator_${op}_extends`, scratch: 'OPERAND', prefix: 'OPERAND'}])
]);
const scratchOperators = new Map(Array.from(operators, ([opcode, spec]) => [spec.native, opcode]));
const indexMenus = new Map([
    ['operator_letter_of', 'data_listindexrandom'], ['data_itemoflist', 'data_listindexrandom'],
    ['data_replaceitemoflist', 'data_listindexrandom'], ['data_insertatlist', 'data_listindexrandom'],
    ['data_deleteoflist', 'data_listindexall']
]);
const supportsIndex = (opcode, value) => value === '' || isMenuIndex(value) ||
    (opcode !== 'operator_letter_of' && (value === 'last' ||
        value === (opcode === 'data_deleteoflist' ? 'all' : 'random')));

const convertScratchBlocksToUnsandboxed = blocks => {
    const nested = new Set();
    for (const block of Object.values(blocks)) {
        if (block.opcode === 'control_if_else') {
            const input = block.inputs.SUBSTACK2;
            const child = input && blocks[input.block];
            if (child && child.parent === block.id && !child.next && !child.comment && !input.shadow &&
                (child.opcode === 'control_if' || child.opcode === 'control_if_else')) nested.add(child.id);
        }
        const spec = operators.get(block.opcode);
        if (!spec || block.comment) continue;
        const parent = blocks[block.parent];
        if (!parent || parent.opcode !== block.opcode) continue;
        for (let i = 1; i <= (spec.prefix === 'NUM' ? 1 : 2); i++) {
            const input = parent.inputs[spec.scratch + i];
            if (!input || input.block !== block.id) continue;
            const shadow = blocks[input.shadow];
            if (!shadow || (shadow.shadow && !shadow.comment && (
                (spec.prefix === 'NUM' && shadow.opcode === 'math_number' && shadow.fields.NUM.value === '') ||
                (spec.prefix === 'TEXT' && shadow.opcode === 'text' &&
                    ['', i === 1 ? 'apple' : 'banana'].includes(shadow.fields.TEXT.value))
            ))) {
                nested.add(block.id);
            }
        }
    }
    for (const block of Object.values(blocks)) {
        const spec = operators.get(block.opcode);
        if (spec) {
            if (nested.has(block.id)) continue;
            const first = `${spec.scratch}1`;
            const second = `${spec.scratch}2`;
            const pending = [block.inputs[second], block.inputs[first]];
            const argumentIds = spec.prefix === 'TEXT' ? ['LABEL'] : [];
            let count = 0;
            block.inputs = {};
            while (pending.length) {
                const input = pending.pop();
                if (input && nested.has(input.block) && blocks[input.block]) {
                    const child = blocks[input.block];
                    pending.push(child.inputs[second], child.inputs[first]);
                    delete blocks[input.block];
                    if (input.shadow) delete blocks[input.shadow];
                } else {
                    if (count && spec.prefix !== 'TEXT') argumentIds.push(count === 1 ? 'LABEL' : `LABEL${count}`);
                    count++;
                    const name = count === 1 ? spec.prefix : spec.prefix + count;
                    argumentIds.push(name);
                    if (!input) continue;
                    block.inputs[name] = Object.assign(input, {name});
                    if (blocks[input.block]) blocks[input.block].parent = block.id;
                    if (blocks[input.shadow]) blocks[input.shadow].parent = block.id;
                }
            }
            block.opcode = spec.native;
            block.mutation = {
                tagName: 'mutation', children: [], argumentids: JSON.stringify(argumentIds),
                extendCount: String(argumentIds.length)
            };
        } else if (block.opcode === 'control_if' || block.opcode === 'control_if_else') {
            if (nested.has(block.id)) continue;
            let current = block;
            const kinds = [];
            const ids = [];
            const inputs = {};
            const move = (input, name) => {
                if (!input) return;
                inputs[name] = Object.assign(input, {name});
                for (const ref of [input.block, input.shadow]) {
                    if (blocks[ref]) blocks[ref].parent = block.id;
                }
            };
            while (current) {
                const n = kinds.length + 1;
                const suffix = n === 1 ? '' : n;
                kinds.push(n === 1 ? 'if' : 'elseif');
                ids.push(`LABEL${n}`, `CONDITION${suffix}`, `THEN${n}`, `SUBSTACK${suffix}`);
                move(current.inputs.CONDITION, `CONDITION${suffix}`);
                move(current.inputs.SUBSTACK, `SUBSTACK${suffix}`);
                if (current.opcode === 'control_if') break;
                const tail = current.inputs.SUBSTACK2;
                if (!tail || !nested.has(tail.block)) {
                    kinds.push('else');
                    ids.push(`LABEL${n + 1}`, `SUBSTACK${n + 1}`);
                    move(tail, `SUBSTACK${n + 1}`);
                    break;
                }
                current = blocks[tail.block];
                delete blocks[tail.block];
            }
            block.inputs = inputs;
            block.opcode = 'control_if_else_extends';
            block.mutation = {
                tagName: 'mutation', children: [], argumentids: JSON.stringify(ids),
                branchkinds: JSON.stringify(kinds)
            };
        } else if (indexMenus.has(block.opcode)) {
            const input = block.inputs[block.opcode === 'operator_letter_of' ? 'LETTER' : 'INDEX'];
            const shadow = input && blocks[input.shadow];
            const field = shadow && shadow.shadow && shadow.fields[indexFields.get(shadow.opcode)];
            if (field && supportsIndex(block.opcode, field.value)) {
                shadow.opcode = indexMenus.get(block.opcode);
                shadow.fields = {INDEX: {name: 'INDEX', value: field.value}};
            }
        }
    }
};

const convertUnsandboxedBlocksToScratch = (blocks, format) => {
    const attach = (input, parent) => {
        for (const ref of input.slice(1)) {
            if (typeof ref === 'string' && blocks[ref]) blocks[ref].parent = parent;
        }
        return input;
    };
    for (const [id, block] of Object.entries(blocks)) {
        const opcode = scratchOperators.get(block.opcode);
        if (opcode) {
            const {scratch, prefix} = operators.get(opcode);
            const first = `${scratch}1`;
            const second = `${scratch}2`;
            const primitive = prefix === 'NUM' ? format.MATH_NUM_PRIMITIVE : format.TEXT_PRIMITIVE;
            const args = getOrderedExtendableValues({...block.inputs, mutation: block.mutation},
                [prefix, 'STRING', 'INPUT'], null);
            const setInput = (inputs, name, input, parent) => {
                if (input) inputs[name] = attach(input, parent);
                else if (prefix !== 'OPERAND') inputs[name] = [format.INPUT_SAME_BLOCK_SHADOW, [primitive, '']];
            };
            let current = block;
            let parent = id;
            for (let i = args.length - 1; i >= 2; i--) {
                const child = uid();
                current.inputs = {
                    [first]: prefix === 'OPERAND' ? [format.INPUT_BLOCK_NO_SHADOW, child] :
                        [format.INPUT_DIFF_BLOCK_SHADOW, child, [primitive, '']]
                };
                setInput(current.inputs, second, args[i], parent);
                current = blocks[child] = {
                    opcode, next: null, parent, fields: {}, shadow: false, topLevel: false
                };
                parent = child;
            }
            current.inputs = {};
            setInput(current.inputs, first, args[0], parent);
            setInput(current.inputs, second, args[1], parent);
            block.opcode = opcode;
            delete block.mutation;
            delete block.fields.PLUS_MINUS;
        } else if (block.opcode === 'control_if_else_extends') {
            const kinds = getIfBranches(block.mutation);
            if (!kinds) continue;
            const inputs = block.inputs;
            let current = block;
            let parent = id;
            for (let i = 0; i < kinds.length; i++) {
                const suffix = i ? i + 1 : '';
                const condition = inputs[`CONDITION${suffix}`];
                const body = inputs[`SUBSTACK${suffix}`];
                const next = kinds[i + 1];
                current.opcode = next ? 'control_if_else' : 'control_if';
                current.inputs = {};
                if (condition) current.inputs.CONDITION = attach(condition, parent);
                if (body) current.inputs.SUBSTACK = attach(body, parent);
                if (!next) break;
                if (next === 'else') {
                    const tail = inputs[`SUBSTACK${i + 2}`];
                    if (tail) current.inputs.SUBSTACK2 = attach(tail, parent);
                    break;
                }
                const child = uid();
                current.inputs.SUBSTACK2 = [format.INPUT_BLOCK_NO_SHADOW, child];
                current = blocks[child] = {next: null, parent, fields: {}, shadow: false, topLevel: false};
                parent = child;
            }
            delete block.mutation;
            delete block.fields.PLUS_MINUS;
        } else if (indexMenus.has(block.opcode)) {
            const input = block.inputs[block.opcode === 'operator_letter_of' ? 'LETTER' : 'INDEX'];
            if (!input || input[0] === format.INPUT_BLOCK_NO_SHADOW) continue;
            const shadowIndex = input.length - 1;
            const ref = input[shadowIndex];
            const shadow = typeof ref === 'string' && blocks[ref];
            if (shadow && shadow.shadow && shadow.opcode === indexMenus.get(block.opcode) &&
                shadow.fields.INDEX && supportsIndex(block.opcode, shadow.fields.INDEX[0])) {
                const value = shadow.fields.INDEX[0];
                input[shadowIndex] = [isMenuIndex(value) ? format.WHOLE_NUM_PRIMITIVE : format.TEXT_PRIMITIVE, value];
                delete blocks[ref];
            }
        }
    }
};

module.exports = {convertScratchBlocksToUnsandboxed, convertUnsandboxedBlocksToScratch};
