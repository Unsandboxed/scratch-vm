const {test} = require('node:test');
const assert = require('node:assert');
const Control = require('../../src/blocks/scratch3_control');
const Runtime = require('../../src/engine/runtime');
const BlockUtility = require('../../src/engine/block-utility');

test('getPrimitives', () => {
    const rt = new Runtime();
    const c = new Control(rt);
    assert.strictEqual(typeof c.getPrimitives(), 'object');
});

test('repeat', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let i = 0;
    const repeat = 10;
    const util = {
        stackFrame: Object.create(null),
        startBranch: function () {
            i++;
            c.repeat({TIMES: repeat}, util);
        }
    };

    // Execute test
    c.repeat({TIMES: 10}, util);
    assert.strictEqual(util.stackFrame.loopCounter, -1);
    assert.strictEqual(i, repeat);
});

test('repeat rounds with round()', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    const roundingTest = (inputForRepeat, expectedTimes) => {
        // Test harness (mocks `util`)
        let i = 0;
        const util = {
            stackFrame: Object.create(null),
            startBranch: function () {
                i++;
                c.repeat({TIMES: inputForRepeat}, util);
            }
        };

        // Execute test
        c.repeat({TIMES: inputForRepeat}, util);
        assert.strictEqual(i, expectedTimes);
    };

    // Execute tests
    roundingTest(3.2, 3);
    roundingTest(3.7, 4);
    roundingTest(3.5, 4);
});

test('repeatUntil', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let i = 0;
    const repeat = 10;
    const util = {
        stackFrame: Object.create(null),
        startBranch: function () {
            i++;
            c.repeatUntil({CONDITION: (i === repeat)}, util);
        }
    };

    // Execute test
    c.repeatUntil({CONDITION: (i === repeat)}, util);
    assert.strictEqual(i, repeat);
});

test('repeatWhile', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let i = 0;
    const repeat = 10;
    const util = {
        stackFrame: Object.create(null),
        startBranch: function () {
            i++;
            // Note !== instead of ===
            c.repeatWhile({CONDITION: (i !== repeat)}, util);
        }
    };

    // Execute test
    c.repeatWhile({CONDITION: (i !== repeat)}, util);
    assert.strictEqual(i, repeat);
});

test('forEach', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    const variableValues = [];
    const variable = {value: 0};
    let value;
    const util = {
        stackFrame: Object.create(null),
        lookupOrCreateVariable: () => variable,
        startBranch: function () {
            variableValues.push(variable.value);
            c.forEach({VARIABLE: {}, VALUE: value}, util);
        }
    };

    // for each (variable) in "5"
    // ..should yield variable values 1, 2, 3, 4, 5
    util.stackFrame = Object.create(null);
    variableValues.splice(0);
    variable.value = 0;
    value = '5';
    c.forEach({VARIABLE: {}, VALUE: value}, util);
    assert.deepEqual(variableValues, [1, 2, 3, 4, 5]);

    // for each (variable) in 4
    // ..should yield variable values 1, 2, 3, 4
    util.stackFrame = Object.create(null);
    variableValues.splice(0);
    variable.value = 0;
    value = 4;
    c.forEach({VARIABLE: {}, VALUE: value}, util);
    assert.deepEqual(variableValues, [1, 2, 3, 4]);
});

test('forever', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let i = 0;
    const util = {
        startBranch: function (branchNum, isLoop) {
            i++;
            assert.strictEqual(branchNum, 1);
            assert.strictEqual(isLoop, true);
        }
    };

    // Execute test
    c.forever(null, util);
    assert.strictEqual(i, 1);
});

test('if / ifElse', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let i = 0;
    const util = {
        startBranch: function (branchNum) {
            i += branchNum;
        }
    };

    // Execute test
    c.if({CONDITION: true}, util);
    assert.strictEqual(i, 1);
    c.if({CONDITION: false}, util);
    assert.strictEqual(i, 1);
    c.ifElse({CONDITION: true}, util);
    assert.strictEqual(i, 2);
    c.ifElse({CONDITION: false}, util);
    assert.strictEqual(i, 4);
});

test('ifElseExtends with branch kinds mutation', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    let selected = 0;
    const util = {
        startBranch: function (branchNum) {
            selected = branchNum;
        }
    };

    c.ifElseExtends({
        CONDITION: false,
        CONDITION2: true,
        mutation: {branchkinds: JSON.stringify(['if', 'elseif', 'else'])}
    }, util);
    assert.strictEqual(selected, 2);

    c.ifElseExtends({
        CONDITION: false,
        CONDITION2: false,
        mutation: {branchkinds: JSON.stringify(['if', 'elseif', 'else'])}
    }, util);
    assert.strictEqual(selected, 3);
});

test('ifElseExtends fallback without mutation', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    let selected = 0;
    const util = {
        startBranch: function (branchNum) {
            selected = branchNum;
        }
    };

    c.ifElseExtends({CONDITION: true, CONDITION2: false}, util);
    assert.strictEqual(selected, 1);

    c.ifElseExtends({CONDITION: false, CONDITION2: false}, util);
    assert.strictEqual(selected, 3);
});

test('_createClone resolves targetId without util', () => {
    const calls = [];
    const cloneTarget = {
        makeClone: () => ({
            goBehindOther: other => calls.push(['goBehindOther', other]),
            startAsClone: () => calls.push(['startAsClone'])
        })
    };
    const runtime = {
        on: () => {},
        getTargetById: id => {
            calls.push(['getTargetById', id]);
            return id === 'target-id' ? cloneTarget : null;
        },
        getSpriteTargetByName: name => {
            calls.push(['getSpriteTargetByName', name]);
            return null;
        },
        addTarget: clone => calls.push(['addTarget', clone])
    };

    const c = new Control(runtime);
    c._createClone({targetId: 'target-id'}, {id: 'self-target'});

    assert.deepStrictEqual(calls[0], ['getTargetById', 'target-id']);
    assert.strictEqual(calls[1][0], 'addTarget');
    assert.deepStrictEqual(calls[2], ['goBehindOther', cloneTarget]);
    assert.deepStrictEqual(calls[3], ['startAsClone']);
});

test('_createClone resolves sprite name without util', () => {
    const calls = [];
    const cloneTarget = {
        makeClone: () => ({
            goBehindOther: other => calls.push(['goBehindOther', other]),
            startAsClone: () => calls.push(['startAsClone'])
        })
    };
    const runtime = {
        on: () => {},
        getTargetById: id => {
            calls.push(['getTargetById', id]);
            return null;
        },
        getSpriteTargetByName: name => {
            calls.push(['getSpriteTargetByName', name]);
            return name === 'Sprite1' ? cloneTarget : null;
        },
        addTarget: clone => calls.push(['addTarget', clone])
    };

    const c = new Control(runtime);
    c._createClone('Sprite1', {id: 'self-target'});

    const sawSpriteIdLookup = calls.some(call => call[0] === 'getTargetById' && call[1] === 'Sprite1');
    const sawSpriteNameLookup = calls.some(call => call[0] === 'getSpriteTargetByName' && call[1] === 'Sprite1');
    const sawAddTarget = calls.some(call => call[0] === 'addTarget');
    const sawGoBehind = calls.some(call => call[0] === 'goBehindOther' && call[1] === cloneTarget);

    assert.ok(sawSpriteIdLookup);
    assert.ok(sawSpriteNameLookup);
    assert.ok(sawAddTarget);
    assert.ok(sawGoBehind);
});

test('switchCaseExtends', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    const selected = [];
    const stackFrame = {};
    const threadFrame = {};
    const util = {
        stackFrame,
        thread: {
            peekStackFrame: () => threadFrame
        },
        startBranch: function (branchNum, isLoop) {
            selected.push({branchNum, isLoop});
        }
    };

    c.switchCaseExtends({
        SWITCH_VALUE: 'b',
        CASE_VALUE: 'a',
        CASE_VALUE2: 'b',
        mutation: {branchkinds: JSON.stringify(['case', 'case', 'default'])}
    }, util);
    assert.deepStrictEqual(selected[0], {branchNum: 2, isLoop: true});
    assert.strictEqual(threadFrame.isBreakable, true);

    // Fall-through to default branch on subsequent iteration.
    c.switchCaseExtends({
        SWITCH_VALUE: 'b',
        CASE_VALUE: 'a',
        CASE_VALUE2: 'b',
        mutation: {branchkinds: JSON.stringify(['case', 'case', 'default'])}
    }, util);
    assert.deepStrictEqual(selected[1], {branchNum: 3, isLoop: true});

    // End of switch: no more branches.
    c.switchCaseExtends({
        SWITCH_VALUE: 'b',
        CASE_VALUE: 'a',
        CASE_VALUE2: 'b',
        mutation: {branchkinds: JSON.stringify(['case', 'case', 'default'])}
    }, util);
    assert.strictEqual(selected.length, 2);

    // Reset frame state and confirm unmatched value starts at default.
    const selectedDefault = [];
    const utilDefault = {
        stackFrame: {},
        thread: {
            peekStackFrame: () => ({})
        },
        startBranch: function (branchNum, isLoop) {
            selectedDefault.push({branchNum, isLoop});
        }
    };
    c.switchCaseExtends({
        SWITCH_VALUE: 'z',
        CASE_VALUE: 'a',
        CASE_VALUE2: 'b',
        mutation: {branchkinds: JSON.stringify(['case', 'case', 'default'])}
    }, utilDefault);
    assert.deepStrictEqual(selectedDefault[0], {branchNum: 3, isLoop: true});
});

test('stop', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    const state = {
        stopAll: 0,
        stopOtherTargetThreads: 0,
        stopThisScript: 0
    };
    const util = {
        stopAll: function () {
            state.stopAll++;
        },
        stopOtherTargetThreads: function () {
            state.stopOtherTargetThreads++;
        },
        stopThisScript: function () {
            state.stopThisScript++;
        }
    };

    // Execute test
    c.stop({STOP_OPTION: 'all'}, util);
    c.stop({STOP_OPTION: 'other scripts in sprite'}, util);
    c.stop({STOP_OPTION: 'other scripts in stage'}, util);
    c.stop({STOP_OPTION: 'this script'}, util);
    assert.strictEqual(state.stopAll, 1);
    assert.strictEqual(state.stopOtherTargetThreads, 2);
    assert.strictEqual(state.stopThisScript, 1);
});

test('counter, incrCounter, clearCounter', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Default value
    assert.strictEqual(c.getCounter(), 0);

    c.incrCounter();
    c.incrCounter();
    assert.strictEqual(c.getCounter(), 2);

    c.clearCounter();
    assert.strictEqual(c.getCounter(), 0);
});

test('allAtOnce', () => {
    const rt = new Runtime();
    const c = new Control(rt);

    // Test harness (mocks `util`)
    let ran = false;
    const frame = {warpMode: false};
    const util = {
        thread: {peekStackFrame: () => frame},
        startBranch: function () {
            ran = true;
        }
    };

    // Execute test
    c.allAtOnce({}, util);
    assert.ok(ran);
    assert.strictEqual(frame.warpMode, true);
});

test('wait', () => {
    const rt = new Runtime();
    const c = new Control(rt);
    const args = {DURATION: .01};
    const waitTime = args.DURATION * 1000;
    const startTest = Date.now();
    const thresholdSmall = 1000 / 60; // only allow the wait to end one 60Hz frame early
    const thresholdLarge = 1000 / 3; // be less picky about when the wait ends, in case CPU load makes the VM run slowly
    let yields = 0;
    const util = new BlockUtility();
    const mockUtil = {
        stackFrame: {},
        yield: () => yields++,
        stackTimerNeedsInit: util.stackTimerNeedsInit,
        startStackTimer: util.startStackTimer,
        stackTimerFinished: util.stackTimerFinished
    };

    c.wait(args, mockUtil);
    assert.strictEqual(yields, 1, 'First wait block yielded');

    // Spin the cpu until enough time passes
    let timeElapsed = 0;
    while (timeElapsed < waitTime) {
        timeElapsed = mockUtil.stackFrame.timer.timeElapsed();
        // In case util.timer is broken - have our own "exit"
        if (Date.now() - startTest > timeElapsed + thresholdSmall) {
            break;
        }
    }

    c.wait(args, mockUtil);
    assert.strictEqual(yields, 1, 'Second call after timeElapsed does not yield');
    assert.strictEqual(waitTime, mockUtil.stackFrame.duration);
    assert.ok(timeElapsed >= (waitTime - thresholdSmall),
        `Wait block ended too early: ${timeElapsed} < ${waitTime} - ${thresholdSmall}`);
    assert.ok(timeElapsed <= (waitTime + thresholdLarge),
        `Wait block ended too late: ${timeElapsed} > ${waitTime} + ${thresholdLarge}`);
});
