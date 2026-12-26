/**
 * @fileoverview
 * Handlers for various SB3 > UBP reserialization 
 * tasks, and vice-versa.
 */

const uid = require('../util/uid');
const {getOrderedExtendableValues} = require('../util/extendable-arguments');

const isMenuIndex = value => Number.isSafeInteger(Number(value)) && Number(value) >= 1;
const letterIndexFields = new Map([
    ['math_number', 'NUM'], ['math_whole_number', 'NUM'], ['math_integer', 'NUM'],
    ['math_positive_number', 'NUM'], ['text', 'TEXT']
]);

const convertScratchBlocksToUnsandboxed = blocks => {
    const nestedJoins = new Set();
    for (const block of Object.values(blocks)) {
        if (block.opcode !== 'operator_join' || block.comment) continue;
        const parent = blocks[block.parent];
        if (!parent || parent.opcode !== 'operator_join') continue;
        for (const [name, defaultText] of [['STRING1', 'apple'], ['STRING2', 'banana']]) {
            const input = parent.inputs[name];
            if (!input || input.block !== block.id) continue;
            const shadow = blocks[input.shadow];
            if (!shadow || (shadow.shadow && !shadow.comment && shadow.opcode === 'text' &&
                ['', defaultText].includes(shadow.fields.TEXT.value))) {
                nestedJoins.add(block.id);
            }
        }
    }
    for (const block of Object.values(blocks)) {
        if (block.opcode === 'operator_join') {
            if (nestedJoins.has(block.id)) continue;
            const pending = [block.inputs.STRING2, block.inputs.STRING1];
            const argumentIds = ['LABEL'];
            block.inputs = {};
            while (pending.length) {
                const input = pending.pop();
                if (input && nestedJoins.has(input.block) && blocks[input.block]) {
                    const child = blocks[input.block];
                    pending.push(child.inputs.STRING2, child.inputs.STRING1);
                    delete blocks[input.block];
                    if (input.shadow) delete blocks[input.shadow];
                } else {
                    const name = argumentIds.length === 1 ? 'TEXT' : `TEXT${argumentIds.length}`;
                    argumentIds.push(name);
                    if (!input) continue;
                    block.inputs[name] = Object.assign(input, {name});
                    if (blocks[input.block]) blocks[input.block].parent = block.id;
                    if (blocks[input.shadow]) blocks[input.shadow].parent = block.id;
                }
            }
            block.opcode = 'string_join_extends';
            block.mutation = {
                tagName: 'mutation', children: [], argumentids: JSON.stringify(argumentIds),
                extendCount: String(argumentIds.length)
            };
        } else if (block.opcode === 'operator_letter_of') {
            const input = block.inputs.LETTER;
            const shadow = input && blocks[input.shadow];
            const field = shadow && shadow.shadow && shadow.fields[letterIndexFields.get(shadow.opcode)];
            if (field && (field.value === '' || isMenuIndex(field.value))) {
                shadow.opcode = 'data_listindexrandom';
                shadow.fields = {INDEX: {name: 'INDEX', value: field.value}};
            }
        }
    }
};

const convertUnsandboxedBlocksToScratch = (blocks, format) => {
    const emptyText = () => [format.INPUT_SAME_BLOCK_SHADOW, [format.TEXT_PRIMITIVE, '']];
    const attach = (input, parent) => {
        for (const ref of input.slice(1)) {
            if (typeof ref === 'string' && blocks[ref]) blocks[ref].parent = parent;
        }
        return input;
    };
    for (const [id, block] of Object.entries(blocks)) {
        if (block.opcode === 'string_join_extends') {
            const args = getOrderedExtendableValues(block.inputs, ['TEXT', 'STRING', 'INPUT']);
            let join = block;
            let parent = id;
            for (let i = args.length - 1; i >= 2; i--) {
                const child = uid();
                join.inputs = {
                    STRING1: [format.INPUT_DIFF_BLOCK_SHADOW, child, [format.TEXT_PRIMITIVE, '']],
                    STRING2: attach(args[i], parent)
                };
                join = blocks[child] = {
                    opcode: 'operator_join', next: null, parent, fields: {}, shadow: false, topLevel: false
                };
                parent = child;
            }
            join.inputs = {
                STRING1: attach(args[0] || emptyText(), parent),
                STRING2: attach(args[1] || emptyText(), parent)
            };
            block.opcode = 'operator_join';
            delete block.mutation;
            delete block.fields.PLUS_MINUS;
        } else if (block.opcode === 'operator_letter_of') {
            const input = block.inputs.LETTER;
            if (!input || input[0] === format.INPUT_BLOCK_NO_SHADOW) continue;
            const shadowIndex = input.length - 1;
            const ref = input[shadowIndex];
            const shadow = typeof ref === 'string' && blocks[ref];
            if (shadow && shadow.shadow && shadow.opcode === 'data_listindexrandom' &&
                shadow.fields.INDEX && (shadow.fields.INDEX[0] === '' || isMenuIndex(shadow.fields.INDEX[0]))) {
                const value = shadow.fields.INDEX[0];
                input[shadowIndex] = [value === '' ? format.TEXT_PRIMITIVE : format.WHOLE_NUM_PRIMITIVE, value];
                delete blocks[ref];
            }
        }
    }
};

module.exports = {convertScratchBlocksToUnsandboxed, convertUnsandboxedBlocksToScratch};
