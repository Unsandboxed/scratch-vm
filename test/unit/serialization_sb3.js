const {test} = require('node:test');
const assert = require('node:assert');
const path = require('path');
const VirtualMachine = require('../../src/index');
const Runtime = require('../../src/engine/runtime');
const Variable = require('../../src/engine/variable');
const sb3 = require('../../src/serialization/sb3');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const exampleProjectPath = path.resolve(__dirname, '../fixtures/clone-cleanup.sb2');
const commentsSB2ProjectPath = path.resolve(__dirname, '../fixtures/comments.sb2');
const commentsSB3ProjectPath = path.resolve(__dirname, '../fixtures/comments.sb3');
const commentsSB3NoDupeIds = path.resolve(__dirname, '../fixtures/comments_no_duplicate_id_serialization.sb3');
const variableReporterSB2ProjectPath = path.resolve(__dirname, '../fixtures/top-level-variable-reporter.sb2');
const topLevelReportersProjectPath = path.resolve(__dirname, '../fixtures/top-level-reporters.sb3');
const draggableSB3ProjectPath = path.resolve(__dirname, '../fixtures/draggable.sb3');
const originSB3ProjectPath = path.resolve(__dirname, '../fixtures/origin.sb3');
const originAbsentSB3ProjectPath = path.resolve(__dirname, '../fixtures/origin-absent.sb3');
const FakeRenderer = require('../fixtures/fake-renderer');

test('serialize', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(exampleProjectPath));
    const result = sb3.serialize(vm.runtime);
    // @todo Analyze
    assert.strictEqual(typeof JSON.stringify(result), 'string');
});

test('deserialize', async () => {
    const vm = new VirtualMachine();
    const {targets} = await sb3.deserialize('', vm.runtime);
    // @todo Analyze
    assert.strictEqual(typeof targets, 'object');
});

test('deserialize monitor with an inherited object property as its ID', async () => {
    const runtime = new Runtime();
    await sb3.deserialize({
        targets: [],
        monitors: [{
            id: 'constructor',
            opcode: 'data_variable',
            params: {VARIABLE: 'x'},
            visible: true,
            x: 0,
            y: 0
        }]
    }, runtime);

    assert.strictEqual(Object.prototype.hasOwnProperty.call(runtime.monitorBlocks._blocks, 'constructor'), true);
    assert.strictEqual(runtime.monitorBlocks._blocks.constructor.opcode, 'data_variable');
});


test('serialize sb2 project with comments as sb3', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB2ProjectPath));
    const result = sb3.serialize(vm.runtime);

    assert.strictEqual(typeof JSON.stringify(result), 'string');
    assert.strictEqual(typeof result.targets, 'object');
    assert.strictEqual(Array.isArray(result.targets), true);
    assert.strictEqual(result.targets.length, 2);

    const stage = result.targets[0];
    assert.strictEqual(stage.isStage, true);
    // The stage has 0 blocks, and 1 workspace comment
    assert.strictEqual(typeof stage.blocks, 'object');
    assert.strictEqual(Object.keys(stage.blocks).length, 0);
    assert.strictEqual(typeof stage.comments, 'object');
    assert.strictEqual(Object.keys(stage.comments).length, 1);
    const stageBlockComments = Object.values(stage.comments).filter(comment => !!comment.blockId);
    const stageWorkspaceComments = Object.values(stage.comments).filter(comment => comment.blockId === null);
    assert.strictEqual(stageBlockComments.length, 0);
    assert.strictEqual(stageWorkspaceComments.length, 1);

    const sprite = result.targets[1];
    assert.strictEqual(sprite.isStage, false);
    assert.strictEqual(typeof sprite.blocks, 'object');
    // Sprite 1 has 6 blocks, 5 block comments, and 1 workspace comment
    assert.strictEqual(Object.keys(sprite.blocks).length, 6);
    assert.strictEqual(typeof sprite.comments, 'object');
    assert.strictEqual(Object.keys(sprite.comments).length, 6);

    const spriteBlockComments = Object.values(sprite.comments).filter(comment => !!comment.blockId);
    const spriteWorkspaceComments = Object.values(sprite.comments).filter(comment => comment.blockId === null);
    assert.strictEqual(spriteBlockComments.length, 5);
    assert.strictEqual(spriteWorkspaceComments.length, 1);
});

test('deserialize sb3 project with comments', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB3ProjectPath));
    const runtime = vm.runtime;

    assert.strictEqual(typeof runtime.targets, 'object');
    assert.strictEqual(Array.isArray(runtime.targets), true);
    assert.strictEqual(runtime.targets.length, 2);

    const stage = runtime.targets[0];
    assert.strictEqual(stage.isStage, true);
    // The stage has 0 blocks, and 1 workspace comment
    assert.strictEqual(typeof stage.blocks, 'object');
    assert.strictEqual(Object.keys(stage.blocks._blocks).length, 0);
    assert.strictEqual(typeof stage.comments, 'object');
    assert.strictEqual(Object.keys(stage.comments).length, 1);
    const stageBlockComments = Object.values(stage.comments).filter(comment => !!comment.blockId);
    const stageWorkspaceComments = Object.values(stage.comments).filter(comment => comment.blockId === null);
    assert.strictEqual(stageBlockComments.length, 0);
    assert.strictEqual(stageWorkspaceComments.length, 1);

    const sprite = runtime.targets[1];
    assert.strictEqual(sprite.isStage, false);
    assert.strictEqual(typeof sprite.blocks, 'object');
    // Sprite 1 has 6 blocks, 5 block comments, and 1 workspace comment
    assert.strictEqual(Object.values(sprite.blocks._blocks).filter(block => !block.shadow).length, 6);
    assert.strictEqual(typeof sprite.comments, 'object');
    assert.strictEqual(Object.keys(sprite.comments).length, 6);

    const spriteBlockComments = Object.values(sprite.comments).filter(comment => !!comment.blockId);
    const spriteWorkspaceComments = Object.values(sprite.comments).filter(comment => comment.blockId === null);
    assert.strictEqual(spriteBlockComments.length, 5);
    assert.strictEqual(spriteWorkspaceComments.length, 1);
});

test('deserialize sb3 project with comments - no duplicate id serialization', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB3NoDupeIds));
    const runtime = vm.runtime;

    assert.strictEqual(typeof runtime.targets, 'object');
    assert.strictEqual(Array.isArray(runtime.targets), true);
    assert.strictEqual(runtime.targets.length, 2);

    const stage = runtime.targets[0];
    assert.strictEqual(stage.isStage, true);
    // The stage has 0 blocks, and 0 workspace comment
    assert.strictEqual(typeof stage.blocks, 'object');
    assert.strictEqual(Object.keys(stage.blocks._blocks).length, 0);
    assert.strictEqual(typeof stage.comments, 'object');
    assert.strictEqual(Object.keys(stage.comments).length, 0);

    const sprite = runtime.targets[1];
    assert.strictEqual(sprite.isStage, false);
    assert.strictEqual(typeof sprite.blocks, 'object');
    // Sprite1 has 1 blocks, 1 block comment, and 1 workspace comment
    assert.strictEqual(Object.values(sprite.blocks._blocks).filter(block => !block.shadow).length, 1);
    assert.strictEqual(typeof sprite.comments, 'object');
    assert.strictEqual(Object.keys(sprite.comments).length, 2);

    const spriteBlockComments = Object.values(sprite.comments).filter(comment => !!comment.blockId);
    const spriteWorkspaceComments = Object.values(sprite.comments).filter(comment => comment.blockId === null);
    assert.strictEqual(spriteBlockComments.length, 1);
    assert.strictEqual(spriteWorkspaceComments.length, 1);
});

test('serializing and deserializing sb3 preserves sprite layer order', async () => {
    const vm = new VirtualMachine();
    vm.attachRenderer(new FakeRenderer());
    await vm.loadProject(readFileToBuffer(path.resolve(__dirname, '../fixtures/ordering.sb2')));
    // Target get layer order needs a renderer,
    // fake the numbers we would get back from the
    // renderer in order to test that they are serialized
    // correctly
    vm.runtime.targets[0].getLayerOrder = () => 0;
    vm.runtime.targets[1].getLayerOrder = () => 20;
    vm.runtime.targets[2].getLayerOrder = () => 10;
    vm.runtime.targets[3].getLayerOrder = () => 30;

    const result = sb3.serialize(vm.runtime);

    assert.strictEqual(typeof JSON.stringify(result), 'string');
    assert.strictEqual(typeof result.targets, 'object');
    assert.strictEqual(Array.isArray(result.targets), true);
    assert.strictEqual(result.targets.length, 4);

    // First check that the sprites are ordered correctly (as they would
    // appear in the target pane)
    assert.strictEqual(result.targets[0].name, 'Stage');
    assert.strictEqual(result.targets[1].name, 'First');
    assert.strictEqual(result.targets[2].name, 'Second');
    assert.strictEqual(result.targets[3].name, 'Third');

    // Check that they are in the correct layer order (as they would render
    // back to front on the stage)
    assert.strictEqual(result.targets[0].layerOrder, 0);
    assert.strictEqual(result.targets[1].layerOrder, 2);
    assert.strictEqual(result.targets[2].layerOrder, 1);
    assert.strictEqual(result.targets[3].layerOrder, 3);

    const serializedObject = await result;
    const {targets, layerOrder} = await sb3.deserialize(
        JSON.parse(JSON.stringify(serializedObject)), new Runtime(), null, false);
    // First check that the sprites are ordered correctly (as they would
    // appear in the target pane)
    assert.strictEqual(targets[0].sprite.name, 'Stage');
    assert.strictEqual(targets[1].sprite.name, 'First');
    assert.strictEqual(targets[2].sprite.name, 'Second');
    assert.strictEqual(targets[3].sprite.name, 'Third');

    // Check that they are in the correct layer order (as they would render
    // back to front on the stage)
    assert.deepEqual(layerOrder, [0, 2, 1, 3]);
});

test('serializeBlocks', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB3ProjectPath));
    const blocks = vm.runtime.targets[1].blocks._blocks;
    const result = sb3.serializeBlocks(blocks);
    // @todo Analyze
    assert.strictEqual(typeof result[0], 'object');
    assert.ok(Object.keys(result[0]).length < Object.keys(blocks).length, 'less blocks in serialized format');
    assert.ok(Array.isArray(result[1]));
});

test('serializeBlocks serializes x and y for topLevel blocks with x,y of 0,0', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(topLevelReportersProjectPath));
    // Verify that there are 2 blocks and they are both top level
    const blocks = vm.runtime.targets[1].blocks._blocks;
    const blockIds = Object.keys(blocks);
    assert.strictEqual(blockIds.length, 2);
    const blocksArray = blockIds.map(key => blocks[key]);
    assert.strictEqual(blocksArray.every(b => b.topLevel), true);
    // Simulate cleaning up the blocks by resetting x and y positions to 0
    blockIds.forEach(blockId => {
        blocks[blockId].x = 0;
        blocks[blockId].y = 0;
    });
    const result = sb3.serializeBlocks(blocks);
    const serializedBlocks = result[0];

    assert.strictEqual(typeof serializedBlocks, 'object');
    const serializedBlockIds = Object.keys(serializedBlocks);
    assert.strictEqual(serializedBlockIds.length, 2);
    const firstBlock = serializedBlocks[serializedBlockIds[0]];
    const secondBlock = serializedBlocks[serializedBlockIds[1]];
    assert.strictEqual(firstBlock.x, 0);
    assert.strictEqual(firstBlock.y, 0);
    assert.strictEqual(secondBlock.x, 0);
    assert.strictEqual(secondBlock.y, 0);
});

test('deserializeBlocks', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB3ProjectPath));
    const blocks = vm.runtime.targets[1].blocks._blocks;
    const serialized = sb3.serializeBlocks(blocks)[0];
    const deserialized = sb3.deserializeBlocks(serialized);
    assert.strictEqual(Object.keys(deserialized).length, Object.keys(blocks).length, 'same number of blocks');
});

test('deserializeBlocks on already deserialized input', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(commentsSB3ProjectPath));
    const blocks = vm.runtime.targets[1].blocks._blocks;
    const serialized = sb3.serializeBlocks(blocks)[0];
    const deserialized = sb3.deserializeBlocks(serialized);
    const deserializedAgain = sb3.deserializeBlocks(deserialized);
    assert.deepEqual(deserialized, deserializedAgain, 'no change from second pass of deserialize');
});

test('getExtensionIdForOpcode', () => {
    assert.strictEqual(sb3.getExtensionIdForOpcode('wedo_loopy'), 'wedo');

    // does not consider CORE to be extensions
    assert.ok(!sb3.getExtensionIdForOpcode('control_loopy'));

    // only considers things before the first underscore
    assert.strictEqual(sb3.getExtensionIdForOpcode('hello_there_loopy'), 'hello');

    // does not return anything for opcodes with no extension
    assert.ok(!sb3.getExtensionIdForOpcode('hello'));

    // forbidden characters must be replaced with '-'
    assert.strictEqual(sb3.getExtensionIdForOpcode('hi:there/happy_people'), 'hi-there-happy');
});

test('(#1608) serializeBlocks maintains top level variable reporters', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(variableReporterSB2ProjectPath));
    const blocks = vm.runtime.targets[0].blocks._blocks;
    const result = sb3.serialize(vm.runtime);
    // Project should have 1 block, a top-level variable reporter
    assert.strictEqual(Object.keys(blocks).length, 1);
    assert.strictEqual(Object.keys(result.targets[0].blocks).length, 1);

    // Make sure deserializing these blocks works
    assert.doesNotThrow(() => {
        sb3.deserialize(JSON.parse(JSON.stringify(result)), vm.runtime);
    });
});

test('(#1850) sprite draggability state read when loading SB3 file', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(draggableSB3ProjectPath));
    const sprite1Obj = vm.runtime.targets.find(target => target.sprite.name === 'Sprite1');
    // Sprite1 in project should have draggable set to true
    assert.strictEqual(sprite1Obj.draggable, true);
});

test('load origin value from SB3 file json metadata', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(originSB3ProjectPath));
    assert.strictEqual(typeof vm.runtime.origin, 'string');
    await vm.loadProject(readFileToBuffer(originAbsentSB3ProjectPath));
    // After loading a project with an origin, then loading one without an origin,
    // origin value should no longer be set.
    assert.strictEqual(vm.runtime.origin, null);
});

test('serialize origin value if it is present', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(originSB3ProjectPath));
    const result = sb3.serialize(vm.runtime);
    assert.strictEqual(typeof result.meta.origin, 'string');
});

test('serialize and deserialize frames in sb3', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const sprite = vm.runtime.targets.find(target => !target.isStage);
            sprite.frames = {
                frameA: {
                    id: 'frameA',
                    x: 123,
                    y: 45,
                    width: 210,
                    height: 130,
                    title: 'Script Group',
                    color: '#4C97FF',
                    minimized: false,
                    locked: true
                }
            };

            const serialized = sb3.serialize(vm.runtime);
            const serializedSprite = serialized.targets.find(target => !target.isStage);
            assert.strictEqual(typeof serializedSprite.frames, 'object');
            assert.ok(Object.prototype.hasOwnProperty.call(serializedSprite.frames, 'frameA'));
            assert.strictEqual(serializedSprite.frames.frameA.title, 'Script Group');
            assert.strictEqual(serializedSprite.frames.frameA.locked, true);

            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), new Runtime(), null, false)
                .then(({targets}) => {
                    const deserializedSprite = targets.find(target => !target.isStage);
                    assert.strictEqual(typeof deserializedSprite.frames, 'object');
                    assert.ok(Object.prototype.hasOwnProperty.call(deserializedSprite.frames, 'frameA'));
                    assert.strictEqual(deserializedSprite.frames.frameA.x, 123);
                    assert.strictEqual(deserializedSprite.frames.frameA.width, 210);
                    assert.strictEqual(deserializedSprite.frames.frameA.title, 'Script Group');
                    assert.strictEqual(deserializedSprite.frames.frameA.locked, true);

                });
        });
});

test('serialize and deserialize target tags in sb3', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const stage = vm.runtime.targets.find(target => target.isStage);
            const sprite = vm.runtime.targets.find(target => !target.isStage);

            stage.tags = ['stage-tag'];
            sprite.tags = ['sprite-tag-a', 'sprite-tag-b'];

            const serialized = sb3.serialize(vm.runtime);
            const serializedStage = serialized.targets.find(target => target.isStage);
            const serializedSprite = serialized.targets.find(target => !target.isStage);

            assert.deepStrictEqual(serializedStage.tags, ['stage-tag']);
            assert.deepStrictEqual(serializedSprite.tags, ['sprite-tag-a', 'sprite-tag-b']);

            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), new Runtime(), null, false)
                .then(({targets}) => {
                    const deserializedStage = targets.find(target => target.isStage);
                    const deserializedSprite = targets.find(target => !target.isStage);

                    assert.deepStrictEqual(deserializedStage.tags, ['stage-tag']);
                    assert.deepStrictEqual(deserializedSprite.tags, ['sprite-tag-a', 'sprite-tag-b']);

                });
        });
});

test('sb3 serialize strips optional list locked state', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const withLockedList = sb3.serialize(vm.runtime);
            const serializedStage = withLockedList.targets.find(target => target.isStage);
            serializedStage.lists['locked-list-id'] = ['Locked List', [1, 2, 3], true];

            const runtime = new Runtime();
            return sb3.deserialize(JSON.parse(JSON.stringify(withLockedList)), runtime, null, false)
                .then(({targets}) => {
                    runtime.targets = targets;
                    const roundTripped = sb3.serialize(runtime);
                    const roundTrippedStage = roundTripped.targets.find(target => target.isStage);
                    assert.deepStrictEqual(roundTrippedStage.lists['locked-list-id'], ['Locked List', [1, 2, 3]]);
                    assert.strictEqual(roundTrippedStage.lists['locked-list-id'].length, 2);

                });
        });
});

test('do not serialize origin value if it is not present', async () => {
    const vm = new VirtualMachine();
    await vm.loadProject(readFileToBuffer(originAbsentSB3ProjectPath));
    const result = sb3.serialize(vm.runtime);
    assert.strictEqual(result.meta.origin, undefined);
});

test('custom type serialization leaves plain scalar and list values intact', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const stage = vm.runtime.targets.find(target => target.isStage);
            stage.createVariable('plain-scalar-id', 'plain scalar', Variable.SCALAR_TYPE, false);
            stage.createVariable('plain-list-id', 'plain list', Variable.LIST_TYPE, false);

            stage.variables['plain-scalar-id'].value = 'hello world';
            stage.variables['plain-list-id'].value = [1, 'two', 3];

            const serialized = sb3.serialize(vm.runtime);
            const runtime = new Runtime();
            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), runtime, null, false)
                .then(({targets}) => {
                    const stageTarget = targets.find(target => target.isStage);
                    const scalar = Object.values(stageTarget.variables).find(variable => variable.name === 'plain scalar');
                    const list = Object.values(stageTarget.variables).find(variable => variable.name === 'plain list');

                    assert.strictEqual(scalar.value, 'hello world');
                    assert.deepStrictEqual(list.value, [1, 'two', 3]);
                });
        });
});

test('custom type wrapper with type=object deserializes to plain object value', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const serialized = sb3.serialize(vm.runtime);
            const stage = serialized.targets.find(target => target.isStage);
            stage.variables['wrapped-object-id'] = [
                'wrapped object',
                {
                    type: 'object',
                    value: {
                        hello: 'world',
                        nested: [1, 2, 3]
                    }
                }
            ];

            const runtime = new Runtime();
            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), runtime, null, false)
                .then(({targets}) => {
                    const stageTarget = targets.find(target => target.isStage);
                    const wrapped = Object.values(stageTarget.variables)
                        .find(variable => variable.name === 'wrapped object');

                    assert.strictEqual(typeof wrapped.value, 'object');
                    assert.strictEqual(wrapped.value.hello, 'world');
                    assert.deepStrictEqual(wrapped.value.nested, [1, 2, 3]);
                });
        });
});

test('registered custom class round-trips through scalar, list, and project storage', () => {
    class UnitPoint {
        constructor (x, y) {
            this.x = x;
            this.y = y;
        }
    }

    const registerPointType = runtime => runtime.registerCustomTypeFromClass('unit_point', UnitPoint, {
        serialize: value => ({x: value.x, y: value.y}),
        deserialize: value => new UnitPoint(value.x, value.y)
    });

    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            registerPointType(vm.runtime);

            const stage = vm.runtime.targets.find(target => target.isStage);
            stage.createVariable('point-scalar-id', 'point scalar', Variable.SCALAR_TYPE, false);
            stage.createVariable('point-list-id', 'point list', Variable.LIST_TYPE, false);

            stage.variables['point-scalar-id'].value = new UnitPoint(3, 4);
            stage.variables['point-list-id'].value = [new UnitPoint(5, 6), {label: 'ok'}];

            vm.runtime.store.unsafe$setProjectStorage({
                payload: {
                    one: new UnitPoint(7, 8),
                    many: [new UnitPoint(9, 10)]
                }
            });

            const serialized = sb3.serialize(vm.runtime);
            const serializedStage = serialized.targets.find(target => target.isStage);
            assert.strictEqual(serializedStage.variables['point-scalar-id'][1].type, 'unit_point');
            assert.strictEqual(serializedStage.lists['point-list-id'][1][0].type, 'unit_point');
            assert.strictEqual(serialized.projectStorage.type, 'object');
            assert.strictEqual(serialized.projectStorage.value.payload.type, 'object');
            assert.strictEqual(serialized.projectStorage.value.payload.value.one.type, 'unit_point');

            const runtime = new Runtime();
            registerPointType(runtime);

            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), runtime, null, false)
                .then(({targets}) => {
                    const stageTarget = targets.find(target => target.isStage);
                    const scalar = Object.values(stageTarget.variables)
                        .find(variable => variable.name === 'point scalar');
                    const list = Object.values(stageTarget.variables)
                        .find(variable => variable.name === 'point list');

                    assert.ok(scalar.value instanceof UnitPoint);
                    assert.ok(list.value[0] instanceof UnitPoint);
                });
        });
});

test('deserialize without meta.ubp keeps custom-type wrappers as raw values', () => {
    const vm = new VirtualMachine();
    return vm.loadProject(readFileToBuffer(exampleProjectPath))
        .then(() => {
            const serialized = sb3.serialize(vm.runtime);
            delete serialized.meta.ubp;

            const stage = serialized.targets.find(target => target.isStage);
            stage.variables['legacy-wrapped-id'] = [
                'legacy wrapped',
                {
                    type: 'object',
                    value: {
                        fruit: 'apple'
                    }
                }
            ];

            const runtime = new Runtime();
            return sb3.deserialize(JSON.parse(JSON.stringify(serialized)), runtime, null, false)
                .then(({targets}) => {
                    const stageTarget = targets.find(target => target.isStage);
                    const wrapped = Object.values(stageTarget.variables)
                        .find(variable => variable.name === 'legacy wrapped');

                    assert.strictEqual(wrapped.value.type, 'object');
                    assert.strictEqual(wrapped.value.value.fruit, 'apple');
                });
        });
});
