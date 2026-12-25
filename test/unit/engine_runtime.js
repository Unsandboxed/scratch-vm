const {test} = require('node:test');
const assert = require('node:assert');
const path = require('path');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');
const MonitorRecord = require('../../src/engine/monitor-record');
const RenderedTarget = require('../../src/sprites/rendered-target');
const Variable = require('../../src/engine/variable');
const {
    BUILT_IN_CUSTOM_TYPES,
    TargetValue,
    CostumeValue,
    SoundValue,
    ScriptValue,
    VariableValue,
    ListValue,
    VectorValue,
    PositionValue
} = require('../../src/engine/custom-types');

test('spec', () => {
    const r = new Runtime();

    assert.strictEqual(typeof Runtime, 'function');
    assert.strictEqual(typeof r, 'object');

    // Test types of cloud data managing functions
    assert.strictEqual(typeof r.hasCloudData, 'function');
    assert.strictEqual(typeof r.canAddCloudVariable, 'function');
    assert.strictEqual(typeof r.addCloudVariable, 'function');
    assert.strictEqual(typeof r.removeCloudVariable, 'function');

    assert.ok(r instanceof Runtime);
});

test('monitorStateEquals', () => {
    const r = new Runtime();
    const id = 'xklj4#!';
    const prevMonitorState = new MonitorRecord({
        id,
        opcode: 'turtle whereabouts',
        value: '25'
    });
    const newMonitorDelta = {
        id,
        value: String(25)
    };
    r.requestAddMonitor(prevMonitorState);
    r.requestUpdateMonitor(newMonitorDelta);

    assert.strictEqual(true, prevMonitorState === r._monitorState.get(id));
    assert.strictEqual(String(25), r._monitorState.get(id).get('value'));
});

test('monitorStateDoesNotEqual', () => {
    const r = new Runtime();
    const id = 'xklj4#!';
    const params = {seven: 7};
    const prevMonitorState = new MonitorRecord({
        id,
        opcode: 'turtle whereabouts',
        value: '25'
    });

    // Value change updates value without dirtying MonitorState
    r.requestAddMonitor(prevMonitorState);
    r._monitorState.dirty = false;
    let newMonitorDelta = {
        id,
        value: String(24)
    };
    r.requestUpdateMonitor(newMonitorDelta);

    assert.strictEqual(false, r._monitorState.dirty);
    assert.strictEqual(String(24), r._monitorState.get(id).get('value'));

    // Prop change
    newMonitorDelta = {
        id: 'xklj4#!',
        params: params
    };
    r.requestUpdateMonitor(newMonitorDelta);

    assert.strictEqual(true, r._monitorState.dirty);
    assert.strictEqual(String(24), r._monitorState.get(id).value);
    assert.strictEqual(params, r._monitorState.get(id).params);
});

test('built-in custom types include sprite by default', () => {
    const r = new Runtime();
    assert.deepStrictEqual(r.getCustomTypeIds(), ['sprite', 'costume', 'sound', 'script', 'variable', 'list', 'vector', 'position']);
});

test('built-in custom type IDs are reserved', () => {
    const r = new Runtime();

    assert.strictEqual(r.registerCustomType('sprite', {
        test: () => true,
        serialize: value => value,
        deserialize: value => value
    }), false);

    assert.strictEqual(r.unregisterCustomType('sprite'), false);
});

test('deserialize built-in custom type wrapper returns sprite value', () => {
    const r = new Runtime();
    const payload = {
        spriteId: 'target-id',
        snapshot: {name: 'Sprite1'}
    };

    const deserialized = r.deserializeCustomTypeValue({
        type: 'sprite',
        value: payload
    });

    assert.strictEqual(deserialized.visualReportType, 'sprite');
    assert.strictEqual(deserialized.spriteId, 'target-id');
    assert.deepStrictEqual(deserialized.value, {
        spriteId: 'target-id',
        name: 'Sprite1',
        isClone: false,
        deleted: false,
        image: ''
    });
});

test('sprite built-in custom type is declared', () => {
    assert.strictEqual(typeof BUILT_IN_CUSTOM_TYPES.sprite, 'object');
    assert.strictEqual(BUILT_IN_CUSTOM_TYPES.sprite.id, 'sprite');
    assert.strictEqual(typeof BUILT_IN_CUSTOM_TYPES.sprite.serialize, 'function');
    assert.strictEqual(typeof BUILT_IN_CUSTOM_TYPES.sprite.deserialize, 'function');
});

test('sprite-shaped values round-trip through built-in sprite type', () => {
    const r = new Runtime();
    const runtimeValue = new TargetValue({
        spriteId: 'target-id',
        snapshot: {
            name: 'Sprite1',
            x: 12,
            y: -3
        }
    }, r);

    const serialized = r.serializeCustomTypeValue(runtimeValue);
    assert.strictEqual(serialized.type, 'sprite');
    assert.deepStrictEqual(serialized.value, {
        spriteId: 'target-id',
        snapshot: {
            name: 'Sprite1',
            x: 12,
            y: -3
        }
    });

    const deserialized = r.deserializeCustomTypeValue(serialized);
    assert.strictEqual(deserialized.visualReportType, 'sprite');
    assert.strictEqual(deserialized.spriteId, 'target-id');
    assert.strictEqual(deserialized.toString(), 'Sprite1');
    assert.deepStrictEqual(deserialized.value, {
        spriteId: 'target-id',
        name: 'Sprite1',
        isClone: false,
        deleted: false,
        image: ''
    });
});

test('new built-in custom value types serialize and deserialize', () => {
    const r = new Runtime();
    const values = [
        new CostumeValue({costumeName: 'Costume 1'}, r),
        new SoundValue({soundName: 'Sound 1'}, r),
        new ScriptValue({source: 'when flag clicked'}),
        new VariableValue({variableId: 'var-id'}, r),
        new ListValue({listId: 'list-id'}, r),
        new VectorValue([1, 2]),
        new PositionValue([3, 4])
    ];

    const serializedTypes = values.map(value => r.serializeCustomTypeValue(value).type);
    assert.deepStrictEqual(serializedTypes, ['costume', 'sound', 'script', 'variable', 'list', 'vector', 'position']);

    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[0])) instanceof CostumeValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[1])) instanceof SoundValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[2])) instanceof ScriptValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[3])) instanceof VariableValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[4])) instanceof ListValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[5])) instanceof VectorValue);
    assert.ok(r.deserializeCustomTypeValue(r.serializeCustomTypeValue(values[6])) instanceof PositionValue);
});

test('variable and list values resolve dynamically by id', () => {
    const r = new Runtime();
    const target = {
        variables: {}
    };
    const variable = new Variable('var-id', 'score', Variable.SCALAR_TYPE, false);
    variable.value = 10;
    const list = new Variable('list-id', 'items', Variable.LIST_TYPE, false);
    list.value = ['a', 'b'];
    target.variables[variable.id] = variable;
    target.variables[list.id] = list;
    r.targets = [target];

    const variableValue = new VariableValue({variableId: 'var-id'}, r);
    const listValue = new ListValue({listId: 'list-id'}, r);

    assert.strictEqual(variableValue.toString(), '10');
    assert.strictEqual(listValue.toString(), 'a, b');

    variable.value = 25;
    list.value = ['x', 'y', 'z'];

    assert.strictEqual(variableValue.toString(), '25');
    assert.strictEqual(listValue.toString(), 'x, y, z');
});

test('RenderedTarget.toValue() converts to sprite custom type', () => {
    const r = new Runtime();
    const sprite = {
        name: 'Sprite1',
        costumes: []
    };
    const target = new RenderedTarget(sprite, r);
    target.id = 'target-id';
    target.isOriginal = false; // This is a clone
    target.x = 42;
    target.y = -9;
    r.targets = [target];

    const spriteValue = target.toValue();
    assert.strictEqual(spriteValue.visualReportType, 'sprite');
    assert.strictEqual(spriteValue.spriteId, 'target-id');
    assert.strictEqual(spriteValue.snapshot.name, 'Sprite1');
    assert.strictEqual(spriteValue.snapshot.isClone, true);
    assert.strictEqual(spriteValue.toString(), 'Sprite1 (clone)', 'Clone shows (clone) indicator');
});

test('normalizeBuiltInCustomTypeValue calls toValue() if present', () => {
    const r = new Runtime();
    const sprite = {
        name: 'Sprite1',
        costumes: []
    };
    const target = new RenderedTarget(sprite, r);
    target.id = 'target-id';
    target.isOriginal = true; // Not a clone
    r.targets = [target];

    const normalized = r.normalizeBuiltInCustomTypeValue(target);
    assert.strictEqual(normalized.visualReportType, 'sprite');
    assert.strictEqual(normalized.spriteId, 'target-id');
    assert.strictEqual(normalized.toString(), 'Sprite1', 'Non-clone shows name only');
});

test('getLabelForOpcode', () => {
    const r = new Runtime();

    const fakeExtension = {
        id: 'fakeExtension',
        name: 'Fake Extension',
        blocks: [
            {
                info: {
                    opcode: 'foo',
                    json: {},
                    text: 'Foo',
                    xml: ''
                }
            },
            {
                info: {
                    opcode: 'foo_2',
                    json: {},
                    text: 'Foo 2',
                    xml: ''
                }
            }
        ]
    };

    r._blockInfo.push(fakeExtension);

    const result1 = r.getLabelForOpcode('fakeExtension_foo');
    assert.strictEqual(typeof result1.category, 'string');
    assert.strictEqual(typeof result1.label, 'string');
    assert.strictEqual(result1.label, 'Fake Extension: Foo');

    const result2 = r.getLabelForOpcode('fakeExtension_foo_2');
    assert.strictEqual(typeof result2.category, 'string');
    assert.strictEqual(typeof result2.label, 'string');
    assert.strictEqual(result2.label, 'Fake Extension: Foo 2');
});

test('Project loaded emits runtime event', async () => {
    const vm = new VirtualMachine();
    const projectUri = path.resolve(__dirname, '../fixtures/default.sb2');
    const project = readFileToBuffer(projectUri);
    let projectLoaded = false;

    vm.runtime.addListener('PROJECT_LOADED', () => {
        projectLoaded = true;
    });

    await vm.loadProject(project);
    assert.strictEqual(projectLoaded, true, 'Project load event emitted');
});

test('Cloud variable limit allows only 10 cloud variables', () => {
    // This is a test of just the cloud variable limit mechanism
    // The functions being tested below need to be used when
    // creating and deleting cloud variables in the runtime.

    const rt = new Runtime();

    assert.strictEqual(rt.hasCloudData(), false);

    for (let i = 0; i < 10; i++) {
        assert.strictEqual(rt.canAddCloudVariable(), true);
        rt.addCloudVariable();
        // Adding a cloud variable should change the
        // result of the hasCloudData check
        assert.strictEqual(rt.hasCloudData(), true);
    }


    // We should be at the cloud variable limit now
    assert.strictEqual(rt.canAddCloudVariable(), false);

    // Removing a cloud variable should allow the addition of exactly one more
    // when we are at the cloud variable limit
    rt.removeCloudVariable();

    assert.strictEqual(rt.canAddCloudVariable(), true);
    rt.addCloudVariable();
    assert.strictEqual(rt.canAddCloudVariable(), false);

    // Disposing of the runtime should reset the cloud variable limitations
    rt.dispose();
    assert.strictEqual(rt.hasCloudData(), false);

    for (let i = 0; i < 10; i++) {
        assert.strictEqual(rt.canAddCloudVariable(), true);
        rt.addCloudVariable();
        assert.strictEqual(rt.hasCloudData(), true);
    }

    // We should be at the cloud variable limit now
    assert.strictEqual(rt.canAddCloudVariable(), false);

});

test('Starting the runtime emits an event', () => {
    let started = false;
    const rt = new Runtime();
    rt.addListener('RUNTIME_STARTED', () => {
        started = true;
    });
    rt.start();
    assert.strictEqual(started, true);
    rt.quit();
});

test('Runtime cannot be started while already running', () => {
    const rt = new Runtime();
    rt.start(); // Start the first time

    // Set up a flag/listener to check if it can be started again
    let started = false;
    rt.addListener('RUNTIME_STARTED', () => {
        started = true;
    });

    // Starting again should not emit another event
    rt.start();
    assert.strictEqual(started, false);
    rt.quit();
});

test('setCompatibilityMode restarts if it was already running', () => {
    const rt = new Runtime();
    rt.start(); // Start the first time

    // Set up a flag/listener to check if it gets started again
    let started = false;
    rt.addListener('RUNTIME_STARTED', () => {
        started = true;
    });

    rt.setCompatibilityMode(true);
    // TW: We make an intentional API change here. Changing compatibility mode won't emit a RUNTIME_STARTED
    // if the runtime is already running.
    assert.strictEqual(started, false);
    rt.quit();
});

test('setCompatibilityMode does not restart if it was not running', () => {
    const rt = new Runtime();

    let started = false;
    rt.addListener('RUNTIME_STARTED', () => {
        started = true;
    });

    rt.setCompatibilityMode(true);
    assert.strictEqual(started, false);
});

test('Disposing the runtime emits an event', () => {
    let disposed = false;
    const rt = new Runtime();
    rt.addListener('RUNTIME_DISPOSED', () => {
        disposed = true;
    });
    rt.dispose();
    assert.strictEqual(disposed, true);
});

test('Clock is reset on runtime dispose', () => {
    const rt = new Runtime();
    const c = rt.ioDevices.clock;
    let simulatedTime = 0;

    c._projectTimer = {
        timeElapsed: () => simulatedTime,
        start: () => {
            simulatedTime = 0;
        }
    };

    assert.ok(c.projectTimer() === 0);
    simulatedTime += 1000;
    assert.ok(c.projectTimer() === 1);
    rt.dispose();
    // When the runtime is disposed, the clock should be reset
    assert.ok(c.projectTimer() === 0);
});
