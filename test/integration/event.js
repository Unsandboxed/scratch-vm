const path = require('path');
const {test} = require('node:test');
const assert = require('node:assert');
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/index');

const uri = path.resolve(__dirname, '../fixtures/event.sb2');
const project = readFileToBuffer(uri);

test('legacy flag and stop-button hats start only for their selected button', async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(project);
    const target = vm.runtime.targets.find(t => t.blocks.getScripts().some(id =>
        t.blocks.getBlock(id).opcode === 'event_whenflagclicked'));
    const flag = target.blocks.getScripts().map(id => target.blocks.getBlock(id))
        .find(block => block.opcode === 'event_whenflagclicked');
    target.blocks.createBlock({...flag, id: 'stop-hat', fields: {BUTTON: {name: 'BUTTON', value: 'STOP'}}});

    const started = id => vm.runtime.threads.some(thread => thread.topBlock === id);
    vm.greenFlag();
    assert.ok(started(flag.id));
    assert.ok(!started('stop-hat'));
    vm.stopAll(true);
    assert.ok(!started(flag.id));
    assert.ok(started('stop-hat'));
    vm.stopAll();
    assert.ok(!started('stop-hat'));
});

test('event', (t, done) => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());

    // Evaluate playground data and exit
    vm.on('playgroundData', e => {
        const threads = JSON.parse(e.threads);
        assert.ok(threads.length > 0);
        vm.quit();
        done();
    });

    // Start VM, load project, and run
    assert.doesNotThrow(() => {
        vm.start();
        vm.clear();
        vm.setCompatibilityMode(false);
        vm.setTurboMode(false);
        vm.loadProject(project).then(() => {
            vm.greenFlag();

            // After two seconds, get playground data and stop
            setTimeout(() => {
                vm.getPlaygroundData();
                vm.stopAll();
            }, 2000);
        });
    });
});
