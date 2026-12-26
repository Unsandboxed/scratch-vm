// @ts-check
module.exports = function (compilerData, {
    IntermediateStackBlock,
    IntermediateInput,
    InputType,
    sanitize
}) {
    /* eslint-disable no-invalid-this,prefer-arrow-callback */
    // Stack
    compilerData.registerBlock([
        'motion_setx',
        'motion_sety',
        'motion_gotoxy'
    ], function (stg, block) {
        const args = {};
        if ('X' in block.inputs) args.x = stg.descendInputOfBlock(block, 'X').toType(InputType.NUMBER);
        if ('Y' in block.inputs) args.y = stg.descendInputOfBlock(block, 'Y').toType(InputType.NUMBER);
        return new IntermediateStackBlock('motion.gotoxy', args);
    }, function (jsg, block) {
        jsg.descendedIntoModulo = false;
        const x = 'x' in block.inputs ? jsg.descendInput(block.inputs.x) : 'target.x';
        const y = 'y' in block.inputs ? jsg.descendInput(block.inputs.y) : 'target.y';
        jsg.source += `target.setXY(${x}, ${y});\n`;
        if (jsg.descendedIntoModulo) {
            jsg.source += `if (target.interpolationData) target.interpolationData = null;\n`;
        }
    }, {
        input: false
    });
    compilerData.registerBlock([
        'motion_changexby',
        'motion_changeyby',
        'motion_changebyxy'
    ], function (stg, block) {
        const args = {};
        const both = this.ir_opcode === 'motion.changebyxy';
        const dx = both ? 'X' : 'DX';
        const dy = both ? 'Y' : 'DY';
        if (dx in block.inputs) args.dx = stg.descendInputOfBlock(block, dx).toType(InputType.NUMBER);
        if (dy in block.inputs) args.dy = stg.descendInputOfBlock(block, dy).toType(InputType.NUMBER);
        return new IntermediateStackBlock('motion.changebyxy', args);
    }, function (jsg, block) {
        // Position reporters round near zero; movement must use the unrounded coordinates.
        const x = 'dx' in block.inputs ? `target.x + ${jsg.descendInput(block.inputs.dx)}` : 'target.x';
        const y = 'dy' in block.inputs ? `target.y + ${jsg.descendInput(block.inputs.dy)}` : 'target.y';
        jsg.source += `target.setXY(${x}, ${y});\n`;
    }, {
        input: false
    });
    compilerData.registerBlock('motion_ifonedgebounce', function () {
        return new IntermediateStackBlock(this.ir_opcode);
    }, `runtime.ext_scratch3_motion._ifOnEdgeBounce(target);\n`, {
        input: false
    });
    compilerData.registerBlock('motion_movesteps', function (stg, block) {
        return new IntermediateStackBlock(this.ir_opcode, {
            steps: stg.descendInputOfBlock(block, 'STEPS').toType(InputType.NUMBER)
        });
    }, function (jsg, block) {
        jsg.source += `runtime.ext_scratch3_motion._moveSteps(${jsg.descendInput(block.inputs.steps)}, target);\n`;
    }, {
        input: false
    });
    compilerData.registerBlock([
        'motion_pointindirection',
        'motion_turnleft',
        'motion_turnright'
    ], function (stg, block) {
        if (this.ir_opcode === 'motion.pointindirection') {
            return new IntermediateStackBlock(this.ir_opcode, {
                direction: stg.descendInputOfBlock(block, 'DIRECTION').toType(InputType.NUMBER)
            });
        }
        return new IntermediateStackBlock('motion.pointindirection', {
            direction: new IntermediateInput(`operator.${
                this.ir_opcode === 'motion.turnright' ? 'add' : 'subtract'
            }`, InputType.NUMBER, {
                left: new IntermediateInput('motion.direction', InputType.NUMBER),
                right: stg.descendInputOfBlock(block, 'DEGREES').toType(InputType.NUMBER)
            })
        });
    }, function (jsg, block) {
        jsg.source += `target.setDirection(${jsg.descendInput(block.inputs.direction)});\n`;
    }, {
        input: false
    });
    compilerData.registerBlock('motion_setrotationstyle', function (stg, block) {
        return new IntermediateStackBlock(this.ir_opcode, {
            style: block.fields.STYLE.value
        });
    }, function (jsg, block) {
        jsg.source += `target.setRotationStyle("${sanitize(block.inputs.style)}");\n`;
    }, {
        input: false
    });
    // Inputs
    compilerData.registerBlock([
        'motion_direction',
        'motion_xposition',
        'motion_yposition'
    ], function () {
        return new IntermediateInput(this.ir_opcode, this.type);
    }, [
        `target.direction`,
        `limitPrecision(target.x)`,
        `limitPrecision(target.y)`
    ], {
        input: true,
        type: InputType.NUMBER_REAL
    });
    compilerData.registerBlock('motion_position', function () {
        return new IntermediateInput(this.ir_opcode, this.type);
    }, `runtime.createBuiltInCustomTypeValue("position", [limitPrecision(target.x), limitPrecision(target.y)])`, {
        input: true,
        type: InputType.ANY
    });
    compilerData.registerBlock('motion_rotationstyle', function () {
        return new IntermediateInput(this.ir_opcode, this.type);
    }, `target.rotationStyle`, {
        input: true,
        type: InputType.STRING
    });
};
