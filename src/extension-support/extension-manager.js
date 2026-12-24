const UnsandboxedExtensions = require('extensions');
const dispatch = require('../dispatch/central-dispatch');
const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');

const ArgumentType = require('./argument-type');
const BlockType = require('./block-type');
const SecurityManager = require('./tw-security-manager');

// These extensions are currently built into the VM repository but should not be loaded at startup.
// TODO: move these out into a separate repository?
// TODO: change extension spec so that library info, including extension ID, can be collected through static methods

class ExtensionManager {
    static defaultBuiltinExtensions = {
        // This is an example that isn't loaded with the other core blocks,
        // but serves as a reference for loading core blocks as extensions.
        coreExample: () => require('../blocks/scratch3_core_example'),
        // These are the non-core built-in extensions.
        pen: () => require('../extensions/scratch3_pen'),
        wedo2: () => require('../extensions/scratch3_wedo2'),
        music: () => require('../extensions/scratch3_music'),
        microbit: () => require('../extensions/scratch3_microbit'),
        text2speech: () => require('../extensions/scratch3_text2speech'),
        translate: () => require('../extensions/scratch3_translate'),
        videoSensing: () => require('../extensions/scratch3_video_sensing'),
        ev3: () => require('../extensions/scratch3_ev3'),
        makeymakey: () => require('../extensions/scratch3_makeymakey'),
        boost: () => require('../extensions/scratch3_boost'),
        gdxfor: () => require('../extensions/scratch3_gdx_for'),
        // tw: core extension
        tw: () => require('../extensions/tw'),
        // external USB extensions
        ...UnsandboxedExtensions.extensions
    };

    /**
     * @typedef {object} ArgumentInfo - Information about an extension block argument
     * @property {ArgumentType} type - the type of value this argument can take
     * @property {*|undefined} default - the default value of this argument (default: blank)
     */

    /**
     * @typedef {object} ConvertedBlockInfo -
     *   Raw extension block data paired with processed data ready for scratch-blocks
     * @property {ExtensionBlockMetadata} info - the raw block info
     * @property {object} json - the scratch-blocks JSON definition for this block
     * @property {string} xml - the scratch-blocks XML definition for this block
     */

    /**
     * @typedef {object} CategoryInfo - Information about a block category
     * @property {string} id - the unique ID of this category
     * @property {string} name - the human-readable name of this category
     * @property {string|undefined} blockIconURI - optional URI for the block icon image
     * @property {string} color1 - the primary color for this category, in '#rrggbb' format
     * @property {string} color2 - the secondary color for this category, in '#rrggbb' format
     * @property {string} color3 - the tertiary color for this category, in '#rrggbb' format
    * @property {string|undefined} appendTo - optional category ID to append this category's blocks into
     * @property {Array.<ConvertedBlockInfo>} blocks - the blocks, separators, etc. in this category
     * @property {Array.<object>} menus - the menus provided by this category
     */

    /**
     * @typedef {object} PendingExtensionWorker - Information about an extension worker still initializing
     * @property {string} extensionURL - the URL of the extension to be loaded by this worker
     * @property {Function} resolve - function to call on successful worker startup
     * @property {Function} reject - function to call on failed worker startup
     */

    static createExtensionService = extensionManager => {
        const service = {};
        service.registerExtensionServiceSync = extensionManager.registerExtensionServiceSync.bind(extensionManager);
        service.allocateWorker = extensionManager.allocateWorker.bind(extensionManager);
        service.onWorkerInit = extensionManager.onWorkerInit.bind(extensionManager);
        service.registerExtensionService = extensionManager.registerExtensionService.bind(extensionManager);
        return service;
    };

    constructor (vm) {
        /**
         * The ID number to provide to the next extension worker.
         * @type {int}
         */
        this.nextExtensionWorker = 0;

        /**
         * FIFO queue of extensions which have been requested but not yet loaded in a worker,
         * along with promise resolution functions to call once the worker is ready or failed.
         *
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingExtensions = [];

        /**
         * Map of worker ID to workers which have been allocated but have not yet finished initialization.
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingWorkers = [];

        /**
         * Map of worker ID to the URL where it was loaded from.
         * @type {Array<string>}
         */
        this.workerURLs = [];

        /**
         * Map of loaded extension URLs/IDs (equivalent for built-in extensions) to service name.
         * @type {Map.<string,string>}
         * @private
         */
        this._loadedExtensions = new Map();

        /**
         * Responsible for determining security policies related to custom extensions.
         */
        this.securityManager = new SecurityManager();

        /**
         * @type {VirtualMachine}
         */
        this.vm = vm;

        /**
         * Keep a reference to the runtime so we can construct internal extension objects.
         * TODO: remove this in favor of extensions accessing the runtime as a service.
         * @type {Runtime}
         */
        this.runtime = vm.runtime;

        this.loadingAsyncExtensions = 0;
        this.asyncExtensionsLoadedCallbacks = [];

        this.builtinExtensions = Object.assign({}, ExtensionManager.defaultBuiltinExtensions);

        /**
         * Hidden provider extension services used only for required block imports.
         * Map key is extension ID.
         * @type {Map<string, {serviceName: string, extensionInfo: ExtensionInfo}>}
         */
        this._requiredBlockProviders = new Map();

        /**
         * Map imported required opcode => consumer extension ID.
         * Used by serialization to persist consumer ownership without changing runtime opcode semantics.
         * @type {Map<string, string>}
         */
        this._requiredBlockOpcodeOwners = new Map();

        dispatch.setService('extensions', ExtensionManager.createExtensionService(this)).catch(e => {
            log.error(`ExtensionManager was unable to register extension service: ${JSON.stringify(e)}`);
        });
    }

    /**
     * Prematurely load the "Scratch" object.
     * @return Promise<Object> The Scratch object/
     */
    _getScratch () {
        return require('./tw-unsandboxed-extension-runner').setupUnsandboxedExtensionAPI(this.vm, true);
    }

    /**
     * Check whether an extension is registered or is in the process of loading. This is intended to control loading or
     * adding extensions so it may return `true` before the extension is ready to be used. Use the promise returned by
     * `loadExtensionURL` if you need to wait until the extension is truly ready.
     * @param {string} extensionID - the ID of the extension.
     * @returns {boolean} - true if loaded, false otherwise.
     */
    isExtensionLoaded (extensionID) {
        return this._loadedExtensions.has(extensionID);
    }

    /**
     * Determine whether an extension with a given ID is built in to the VM, such as pen.
     * Note that "core extensions" like motion will return false here.
     * @param {string} extensionId
     * @returns {boolean}
     */
    isBuiltinExtension (extensionId) {
        return Object.prototype.hasOwnProperty.call(this.builtinExtensions, extensionId);
    }

    /**
     * Synchronously load an internal extension (core or non-core) by ID. This call will
     * fail if the provided id is not does not match an internal extension.
     * @param {string} extensionId - the ID of an internal extension
     */
    loadExtensionIdSync (extensionId) {
        if (!this.isBuiltinExtension(extensionId)) {
            log.warn(`Could not find extension ${extensionId} in the built in extensions.`);
            return;
        }

        require('./tw-unsandboxed-extension-runner').setupUnsandboxedExtensionAPI(this.vm);

        /** @TODO dupe handling for non-builtin extensions. See commit 670e51d33580e8a2e852b3b038bb3afc282f81b9 */
        if (this.isExtensionLoaded(extensionId)) {
            const message = `Rejecting attempt to load a second extension with ID ${extensionId}`;
            log.warn(message);
            return;
        }

        const extension = this.builtinExtensions[extensionId]();
        const extensionInstance = new extension(this.runtime);
        const serviceName = this._registerInternalExtension(extensionInstance);
        this._loadedExtensions.set(extensionId, serviceName);
        this._requiredBlockProviders.delete(extensionId);
        this._refreshRequiredBlockConsumers(extensionId);
        this._refreshProvidedBlockTargets(extensionId);
        this.runtime.compilerRegisterExtension(extensionId, extensionInstance);
    }

    addBuiltinExtension (extensionId, extensionClass) {
        this.builtinExtensions[extensionId] = () => extensionClass;
    }

    _isValidExtensionURL (extensionURL) {
        try {
            const parsedURL = new URL(extensionURL);
            return (
                parsedURL.protocol === 'https:' ||
                parsedURL.protocol === 'http:' ||
                parsedURL.protocol === 'data:' ||
                parsedURL.protocol === 'file:'
            );
        } catch (e) {
            return false;
        }
    }

    /**
     * Load an extension by URL or internal extension ID
     * @param {string} extensionURL - the URL for the extension to load OR the ID of an internal extension
     * @returns {Promise} resolved once the extension is loaded and initialized or rejected on failure
     */
    async loadExtensionURL (extensionURL) {
        if (this.isBuiltinExtension(extensionURL)) {
            this.loadExtensionIdSync(extensionURL);
            return;
        }

        if (this.isExtensionURLLoaded(extensionURL)) {
            // Extension is already loaded.
            return;
        }

        if (!this._isValidExtensionURL(extensionURL)) {
            throw new Error(`Invalid extension URL: ${extensionURL}`);
        }

        this.loadingAsyncExtensions++;

        const sandboxMode = await this.securityManager.getSandboxMode(extensionURL);
        const rewritten = await this.securityManager.rewriteExtensionURL(extensionURL);

        if (sandboxMode === 'unsandboxed') {
            const {load} = require('./tw-unsandboxed-extension-runner');
            const extensionObjects = await load(rewritten, this.vm)
                .catch(error => this._failedLoadingExtensionScript(error));
            const fakeWorkerId = this.nextExtensionWorker++;

            for (const extensionObject of extensionObjects) {
                const extensionInfo = extensionObject.getInfo();
                this._checkExternalCommunication(extensionInfo);
                const serviceName = `unsandboxed.${fakeWorkerId}.${extensionInfo.id}`;
                dispatch.setServiceSync(serviceName, extensionObject);
                dispatch.callSync('extensions', 'registerExtensionServiceSync', serviceName);
                this._loadedExtensions.set(extensionInfo.id, serviceName);
                this.runtime[`cext_${extensionInfo.id}`] = extensionObject;
            }

            this.workerURLs[fakeWorkerId] = extensionURL;
            this._finishedLoadingExtensionScript();
            return;
        }

        if (sandboxMode !== 'iframe') {
            throw new Error(`Invalid sandbox mode: ${sandboxMode}`);
        }
        const ExtensionWorker = (await import(/* webpackChunkName: "iframe-extension-worker" */ './tw-iframe-extension-worker')).default;

        return new Promise((resolve, reject) => {
            this.pendingExtensions.push({extensionURL: rewritten, resolve, reject});
            dispatch.addWorker(new ExtensionWorker());
        }).catch(error => this._failedLoadingExtensionScript(error));
    }

    /**
     * @param {ExtensionInfo} extensionInfo - the custom extension's metadata from getInfo()
     * @private
     */
    _checkExternalCommunication (extensionInfo) {
        // Unless the extension declares that it doesn't allow external communication, we assume it does.
        if (!extensionInfo || extensionInfo.externalCommunication !== false) {
            this.runtime.setExternalCommunicationMethod('customExtensions', true);
        }
    }

    /**
     * Wait until all async extensions have loaded
     * @returns {Promise} resolved when all async extensions have loaded
     */
    allAsyncExtensionsLoaded () {
        if (this.loadingAsyncExtensions === 0) {
            return;
        }
        return new Promise((resolve, reject) => {
            this.asyncExtensionsLoadedCallbacks.push({
                resolve,
                reject
            });
        });
    }

    /**
     * Regenerate blockinfo for any loaded extensions
     * @param {string} [optExtensionId] Optional extension ID for refreshing
     * @returns {Promise} resolved once all the extensions have been reinitialized
     */
    refreshBlocks (optExtensionId) {
        const refresh = serviceName => dispatch.call(serviceName, 'getInfo')
            .then(info => {
                info = this._prepareExtensionInfo(serviceName, info);
                info = this._applyProvidesSourceVisibility(info);
                info = this._injectRequiredBlocks(info);
                info = this._injectProvidedBlocks(info);
                dispatch.call('runtime', '_refreshExtensionPrimitives', info);
            })
            .catch(e => {
                log.error('Failed to refresh built-in extension primitives', e);
            });
        if (optExtensionId) {
            if (!this._loadedExtensions.has(optExtensionId)) {
                return Promise.reject(new Error(`Unknown extension: ${optExtensionId}`));
            }
            return refresh(this._loadedExtensions.get(optExtensionId));
        }
        const allPromises = Array.from(this._loadedExtensions.values()).map(refresh);
        return Promise.all(allPromises);
    }

    allocateWorker () {
        const id = this.nextExtensionWorker++;
        const workerInfo = this.pendingExtensions.shift();
        this.pendingWorkers[id] = workerInfo;
        this.workerURLs[id] = workerInfo.extensionURL;
        return [id, workerInfo.extensionURL];
    }

    /**
     * Synchronously collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionServiceSync (serviceName) {
        const info = dispatch.callSync(serviceName, 'getInfo');
        this._registerExtensionInfo(serviceName, info);
    }

    /**
     * Collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionService (serviceName) {
        dispatch.call(serviceName, 'getInfo').then(info => {
            // Sandboxed extensions are not a meaningful security boundary in practice so it is fine to just accept
            // their self-declared external communication capability.
            this._checkExternalCommunication(info);

            this._loadedExtensions.set(info.id, serviceName);
            this._registerExtensionInfo(serviceName, info);
            this._requiredBlockProviders.delete(info.id);
            this._refreshRequiredBlockConsumers(info.id);
            this._refreshProvidedBlockTargets(info.id);
            this._refreshProvidedBlockSourcesForTarget(info.id);
            this._finishedLoadingExtensionScript();
        });
    }

    _finishedLoadingExtensionScript () {
        this.loadingAsyncExtensions--;
        if (this.loadingAsyncExtensions === 0) {
            this.asyncExtensionsLoadedCallbacks.forEach(i => i.resolve());
            this.asyncExtensionsLoadedCallbacks = [];
        }
    }

    _failedLoadingExtensionScript (error) {
        // Don't set the current extension counter to 0, otherwise it will go negative if another
        // extension finishes or fails to load.
        this.loadingAsyncExtensions--;
        this.asyncExtensionsLoadedCallbacks.forEach(i => i.reject(error));
        this.asyncExtensionsLoadedCallbacks = [];
        // Re-throw error so the promise still rejects.
        throw error;
    }

    /**
     * Called by an extension worker to indicate that the worker has finished initialization.
     * @param {int} id - the worker ID.
     * @param {*?} e - the error encountered during initialization, if any.
     */
    onWorkerInit (id, e) {
        const workerInfo = this.pendingWorkers[id];
        delete this.pendingWorkers[id];
        if (e) {
            delete this.workerURLs[id];
            workerInfo.reject(e);
        } else {
            workerInfo.resolve();
        }
    }

    /**
     * Register an internal (non-Worker) extension object
     * @param {object} extensionObject - the extension object to register
     * @returns {string} The name of the registered extension service
     */
    _registerInternalExtension (extensionObject) {
        const extensionInfo = extensionObject.getInfo();
        const fakeWorkerId = this.nextExtensionWorker++;
        const serviceName = `extension_${fakeWorkerId}_${extensionInfo.id}`;
        dispatch.setServiceSync(serviceName, extensionObject);
        dispatch.callSync('extensions', 'registerExtensionServiceSync', serviceName);
        return serviceName;
    }

    /**
     * Sanitize extension info then register its primitives with the VM.
     * @param {string} serviceName - the name of the service hosting the extension
     * @param {ExtensionInfo} extensionInfo - the extension's metadata
     * @private
     */
    _registerExtensionInfo (serviceName, extensionInfo) {
        extensionInfo = this._prepareExtensionInfo(serviceName, extensionInfo);
        extensionInfo = this._applyProvidesSourceVisibility(extensionInfo);
        extensionInfo = this._injectRequiredBlocks(extensionInfo);
        extensionInfo = this._injectProvidedBlocks(extensionInfo);
        dispatch.call('runtime', '_registerExtensionPrimitives', extensionInfo).catch(e => {
            log.error(`Failed to register primitives for extension on service ${serviceName}:`, e);
        });
    }

    _applyProvidesSourceVisibility (extensionInfo) {
        if (!extensionInfo || !extensionInfo.provides || typeof extensionInfo.provides !== 'object') {
            return extensionInfo;
        }

        const normalizeProvidedEntry = entry => {
            const value = String(entry).trim();
            if (!value) {
                return null;
            }
            if (value === '---') {
                return '---';
            }
            return value;
        };

        const providedOpcodes = new Set();
        const providedOpcodeTargets = new Map();
        for (const targetId of Object.keys(extensionInfo.provides)) {
            const opcodes = extensionInfo.provides[targetId];
            if (!Array.isArray(opcodes)) {
                continue;
            }

            for (const opcode of opcodes) {
                const normalizedOpcode = normalizeProvidedEntry(opcode);
                if (!normalizedOpcode || normalizedOpcode === '---') {
                    continue;
                }

                providedOpcodes.add(normalizedOpcode);
                if (!providedOpcodeTargets.has(normalizedOpcode)) {
                    providedOpcodeTargets.set(normalizedOpcode, []);
                }
                providedOpcodeTargets.get(normalizedOpcode).push(targetId);
            }
        }

        if (providedOpcodes.size === 0 || !Array.isArray(extensionInfo.blocks)) {
            return extensionInfo;
        }

        const targetColorSources = new Map();
        for (const targetIdList of providedOpcodeTargets.values()) {
            for (const targetId of targetIdList) {
                if (targetColorSources.has(targetId)) {
                    continue;
                }

                const targetService = this._loadedExtensions.get(targetId);
                if (!targetService) {
                    continue;
                }

                try {
                    const targetInfo = this._prepareExtensionInfo(targetService, dispatch.callSync(targetService, 'getInfo'));
                    targetColorSources.set(targetId, targetInfo);
                } catch (e) {
                    log.warn(`Failed to inspect provided target metadata from ${targetId}: ${e.message}`);
                }
            }
        }

        const nextBlocks = extensionInfo.blocks.map(blockInfo => {
            if (!blockInfo || blockInfo === '---' || typeof blockInfo !== 'object') {
                return blockInfo;
            }

            if (!providedOpcodes.has(blockInfo.opcode)) {
                return blockInfo;
            }

            const nextInfo = Object.assign({}, blockInfo, {
                hideFromPalette: true
            });

            const targetIds = providedOpcodeTargets.get(String(blockInfo.opcode)) || [];
            for (const targetId of targetIds) {
                const colorSourceInfo = targetColorSources.get(targetId);
                if (!colorSourceInfo) {
                    continue;
                }

                const resolvedColors = this._resolveRequiredBlockColors(blockInfo, colorSourceInfo);
                if (resolvedColors) {
                    nextInfo.color1 = resolvedColors.color1;
                    nextInfo.color2 = resolvedColors.color2;
                    nextInfo.color3 = resolvedColors.color3;
                    nextInfo.color4 = resolvedColors.color4;
                }
                break;
            }

            return nextInfo;
        });

        return Object.assign({}, extensionInfo, {
            blocks: nextBlocks
        });
    }

    _injectProvidedBlocks (extensionInfo) {
        if (!extensionInfo || !extensionInfo.id) {
            return extensionInfo;
        }

        const normalizeProvidedEntry = entry => {
            const value = String(entry).trim();
            if (!value) {
                return null;
            }
            if (value === '---') {
                return '---';
            }
            return value;
        };

        const merged = Object.assign({}, extensionInfo, {
            blocks: Array.isArray(extensionInfo.blocks) ? extensionInfo.blocks.slice() : [],
            menus: Object.assign({}, extensionInfo.menus || {})
        });

        const pushSeparator = blocks => {
            if (blocks.length > 0 && blocks[blocks.length - 1] !== '---') {
                blocks.push('---');
            }
        };

        const normalizeSeparators = blocks => {
            const normalized = [];
            for (const block of blocks) {
                if (block === '---') {
                    if (normalized.length === 0 || normalized[normalized.length - 1] === '---') {
                        continue;
                    }
                }
                normalized.push(block);
            }
            while (normalized.length > 0 && normalized[normalized.length - 1] === '---') {
                normalized.pop();
            }
            return normalized;
        };

        for (const [providerId, providerService] of this._loadedExtensions.entries()) {
            if (providerId === extensionInfo.id) {
                continue;
            }

            let providerInfo;
            try {
                providerInfo = this._prepareExtensionInfo(providerService, dispatch.callSync(providerService, 'getInfo'));
            } catch (e) {
                log.warn(`Failed to inspect provides metadata from ${providerId}: ${e.message}`);
                continue;
            }

            if (!providerInfo || !providerInfo.provides || typeof providerInfo.provides !== 'object') {
                continue;
            }

            const providedOpcodes = providerInfo.provides[extensionInfo.id];
            if (!Array.isArray(providedOpcodes) || providedOpcodes.length === 0) {
                continue;
            }

            const providerBlocks = providerInfo.blocks || [];
            const providerSection = [];
            const sectionExtendedOpcodes = new Set();

            for (const providedOpcode of providedOpcodes) {
                const normalizedProvidedEntry = normalizeProvidedEntry(providedOpcode);
                if (!normalizedProvidedEntry) {
                    continue;
                }

                if (normalizedProvidedEntry === '---') {
                    providerSection.push('---');
                    continue;
                }

                const blockOpcode = normalizedProvidedEntry;
                const providedExtendedOpcode = `${providerId}_${blockOpcode}`;

                const alreadyInTarget = merged.blocks.some(block =>
                    block &&
                    typeof block === 'object' &&
                    block.extendedOpcode === providedExtendedOpcode
                );
                if (alreadyInTarget || sectionExtendedOpcodes.has(providedExtendedOpcode)) {
                    continue;
                }

                const providerBlock = providerBlocks.find(block =>
                    block &&
                    block !== '---' &&
                    block.opcode === blockOpcode
                );
                if (!providerBlock) {
                    log.warn(`Provided block ${providedExtendedOpcode} was not found in provider ${providerId}`);
                    continue;
                }

                const providedBlock = this._cloneRequiredBlockInfo(
                    providerId,
                    providerBlock,
                    merged.menus,
                    providerInfo.menus || {},
                    providerInfo,
                    {
                        forceShowInPalette: true,
                        colorSourceInfo: extensionInfo
                    }
                );

                providerSection.push(providedBlock);
                sectionExtendedOpcodes.add(providedExtendedOpcode);
            }

            const normalizedSection = normalizeSeparators(providerSection);
            if (normalizedSection.length === 0) {
                continue;
            }

            const providerName = String(maybeFormatMessage(providerInfo.name || providerId)).trim() || providerId;
            const providerLabel = {
                blockType: BlockType.LABEL,
                text: `Provided by ${providerName}`,
                webClass: 'providedByLabel',
                labelIcon: 'arrow'
            };

            pushSeparator(merged.blocks);
            merged.blocks.push(providerLabel);
            merged.blocks.push(...normalizedSection);
        }

        return merged;
    }

    _injectRequiredBlocks (extensionInfo) {
        if (!extensionInfo || !extensionInfo.requires || typeof extensionInfo.requires !== 'object') {
            return extensionInfo;
        }

        for (const [opcode, ownerId] of this._requiredBlockOpcodeOwners.entries()) {
            if (ownerId === extensionInfo.id) {
                this._requiredBlockOpcodeOwners.delete(opcode);
            }
        }

        const merged = Object.assign({}, extensionInfo, {
            blocks: Array.isArray(extensionInfo.blocks) ? extensionInfo.blocks.slice() : [],
            menus: Object.assign({}, extensionInfo.menus || {})
        });

        let insertedAny = false;

        for (const providerId of Object.keys(extensionInfo.requires)) {
            const providerIsLoaded = providerId !== extensionInfo.id && this._loadedExtensions.has(providerId);
            if (providerIsLoaded) {
                continue;
            }

            const requestedBlocks = extensionInfo.requires[providerId];
            if (!Array.isArray(requestedBlocks) || requestedBlocks.length === 0) {
                continue;
            }

            const provider = this._getRequiredBlockProvider(providerId);
            if (!provider) {
                log.warn(`Unable to load required block provider: ${providerId}`);
                continue;
            }

            const providerBlocks = provider.extensionInfo.blocks || [];

            for (const requestedOpcode of requestedBlocks) {
                const blockOpcode = String(requestedOpcode);
                const importedExtendedOpcode = `${providerId}_${blockOpcode}`;

                const alreadyImported = merged.blocks.some(block =>
                    block &&
                    typeof block === 'object' &&
                    block.extendedOpcode === importedExtendedOpcode
                );
                if (alreadyImported) {
                    continue;
                }

                const providerBlock = providerBlocks.find(block =>
                    block &&
                    block !== '---' &&
                    block.opcode === blockOpcode
                );

                if (!providerBlock) {
                    log.warn(`Required block ${importedExtendedOpcode} was not found in provider ${providerId}`);
                    continue;
                }

                const importedBlock = this._cloneRequiredBlockInfo(
                    providerId,
                    providerBlock,
                    merged.menus,
                    provider.extensionInfo.menus || {},
                    provider.extensionInfo
                );

                this._requiredBlockOpcodeOwners.set(importedExtendedOpcode, extensionInfo.id);

                if (!insertedAny) {
                    if (merged.blocks.length > 0 && merged.blocks[merged.blocks.length - 1] !== '---') {
                        merged.blocks.push('---');
                    }
                    insertedAny = true;
                }
                merged.blocks.push(importedBlock);
            }
        }

        return merged;
    }

    _refreshRequiredBlockConsumers (providerId) {
        for (const [extensionId, serviceName] of this._loadedExtensions.entries()) {
            if (extensionId === providerId) {
                continue;
            }

            dispatch.call(serviceName, 'getInfo')
                .then(info => {
                    if (!info || !info.requires || typeof info.requires !== 'object') {
                        return;
                    }

                    if (!Object.prototype.hasOwnProperty.call(info.requires, providerId)) {
                        return;
                    }

                    return this.refreshBlocks(extensionId);
                })
                .catch(e => {
                    log.warn(`Failed to refresh required block consumer ${extensionId} for provider ${providerId}: ${e.message}`);
                });
        }
    }

    _refreshProvidedBlockTargets (providerId) {
        const providerService = this._loadedExtensions.get(providerId);
        if (!providerService) {
            return;
        }

        dispatch.call(providerService, 'getInfo')
            .then(info => {
                if (!info || !info.provides || typeof info.provides !== 'object') {
                    return;
                }

                for (const targetId of Object.keys(info.provides)) {
                    if (!this._loadedExtensions.has(targetId)) {
                        continue;
                    }
                    this.refreshBlocks(targetId);
                }
            })
            .catch(e => {
                log.warn(`Failed to refresh provided block targets for ${providerId}: ${e.message}`);
            });
    }

    _refreshProvidedBlockSourcesForTarget (targetId) {
        for (const [providerId, providerService] of this._loadedExtensions.entries()) {
            if (providerId === targetId) {
                continue;
            }

            dispatch.call(providerService, 'getInfo')
                .then(info => {
                    if (!info || !info.provides || typeof info.provides !== 'object') {
                        return;
                    }

                    if (!Object.prototype.hasOwnProperty.call(info.provides, targetId)) {
                        return;
                    }

                    return this.refreshBlocks(providerId);
                })
                .catch(e => {
                    log.warn(`Failed to refresh provided block source ${providerId} for target ${targetId}: ${e.message}`);
                });
        }
    }

    _getRequiredBlockProvider (providerId) {
        if (this._requiredBlockProviders.has(providerId)) {
            return this._requiredBlockProviders.get(providerId);
        }

        // Reuse already loaded providers when available.
        if (this._loadedExtensions.has(providerId)) {
            const loadedService = this._loadedExtensions.get(providerId);
            try {
                const loadedInfo = this._prepareExtensionInfo(loadedService, dispatch.callSync(loadedService, 'getInfo'));
                const loadedProvider = {
                    serviceName: loadedService,
                    extensionInfo: loadedInfo
                };
                this._requiredBlockProviders.set(providerId, loadedProvider);
                return loadedProvider;
            } catch (e) {
                log.warn(`Failed to inspect loaded provider ${providerId}: ${e.message}`);
            }
        }

        if (!this.isBuiltinExtension(providerId)) {
            return null;
        }

        try {
            const extensionModule = this.builtinExtensions[providerId]();
            const extensionInstance = this._instantiateRequiredProvider(extensionModule);

            if (!extensionInstance || typeof extensionInstance.getInfo !== 'function') {
                log.warn(`Failed to instantiate required provider ${providerId}`);
                return null;
            }

            const extensionInfo = extensionInstance.getInfo();
            const fakeWorkerId = this.nextExtensionWorker++;
            const serviceName = `required_${fakeWorkerId}_${providerId}`;
            dispatch.setServiceSync(serviceName, extensionInstance);

            const preparedInfo = this._prepareExtensionInfo(serviceName, extensionInfo);
            const provider = {
                serviceName,
                extensionInfo: preparedInfo
            };

            this._requiredBlockProviders.set(providerId, provider);
            return provider;
        } catch (e) {
            log.error(`Failed to create required block provider ${providerId}: ${e.message}`);
            return null;
        }
    }

    _instantiateRequiredProvider (extensionModule) {
        const candidates = [
            extensionModule,
            extensionModule && extensionModule.default
        ];

        for (const candidate of candidates) {
            const instance = this._toProviderInstance(candidate);
            if (instance) {
                return instance;
            }
        }

        return null;
    }

    _toProviderInstance (candidate) {
        if (!candidate) {
            return null;
        }

        if (typeof candidate.getInfo === 'function') {
            return candidate;
        }

        if (typeof candidate !== 'function') {
            return null;
        }

        try {
            const constructed = new candidate(this.runtime);
            if (constructed && typeof constructed.getInfo === 'function') {
                return constructed;
            }
        } catch (e) {
            // Some modules export a plain function factory instead of a class.
        }

        try {
            const created = candidate(this.runtime);
            if (created && typeof created.getInfo === 'function') {
                return created;
            }
        } catch (e) {
            return null;
        }

        return null;
    }

    _cloneRequiredBlockInfo (providerId, providerBlock, consumerMenus, providerMenus, providerInfo, options) {
        const clonedBlock = Object.assign({}, providerBlock);
        clonedBlock.arguments = Object.assign({}, providerBlock.arguments || {});
        clonedBlock.extendedOpcode = `${providerId}_${providerBlock.opcode}`;

        if (options && options.forceShowInPalette) {
            clonedBlock.hideFromPalette = false;
        }

        const colorSourceInfo = (options && options.colorSourceInfo) || providerInfo;
        const resolvedColors = this._resolveRequiredBlockColors(providerBlock, colorSourceInfo);
        if (resolvedColors) {
            clonedBlock.color1 = resolvedColors.color1;
            clonedBlock.color2 = resolvedColors.color2;
            clonedBlock.color3 = resolvedColors.color3;
            clonedBlock.color4 = resolvedColors.color4;
        }

        for (const argumentName of Object.keys(clonedBlock.arguments)) {
            const argumentInfo = clonedBlock.arguments[argumentName];
            if (!argumentInfo || typeof argumentInfo !== 'object') {
                continue;
            }

            const clonedArgument = Object.assign({}, argumentInfo);
            if (typeof clonedArgument.menu === 'string') {
                const sourceMenuName = clonedArgument.menu;
                if (!Object.prototype.hasOwnProperty.call(consumerMenus, sourceMenuName) &&
                    Object.prototype.hasOwnProperty.call(providerMenus, sourceMenuName)) {
                    const clonedMenuInfo = Object.assign({}, providerMenus[sourceMenuName], {
                        extensionId: providerId
                    });
                    consumerMenus[sourceMenuName] = clonedMenuInfo;
                }
            }

            clonedBlock.arguments[argumentName] = clonedArgument;
        }

        return clonedBlock;
    }

    _resolveRequiredBlockColors (providerBlock, providerInfo) {
        if (!this.runtime || typeof this.runtime._mapColours !== 'function') {
            return null;
        }

        const blockForColorMapping = Object.assign({}, providerBlock);
        const providerFallbackColors = Object.assign({}, providerInfo || {});
        const resolved = this.runtime._mapColours(blockForColorMapping, false, providerFallbackColors);

        return {
            color1: resolved.color1,
            color2: resolved.color2,
            color3: resolved.color3,
            color4: resolved.color4
        };
    }

    getRequiredBlockOwnerForOpcode (opcode) {
        return this._requiredBlockOpcodeOwners.get(opcode) || null;
    }

    /**
     * Modify the provided text as necessary to ensure that it may be used as an attribute value in valid XML.
     * @param {string} text - the text to be sanitized
     * @returns {string} - the sanitized text
     * @private
     */
    _sanitizeID (text) {
        return text.toString().replace(/[<"&]/, '_');
    }

    /**
     * Apply minor cleanup and defaults for optional extension fields.
     * TODO: make the ID unique in cases where two copies of the same extension are loaded.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionInfo} extensionInfo - the extension info to be sanitized
     * @returns {ExtensionInfo} - a new extension info object with cleaned-up values
     * @private
     */
    _prepareExtensionInfo (serviceName, extensionInfo) {
        extensionInfo = Object.assign({}, extensionInfo);
        if (!/^[a-z0-9]+$/i.test(extensionInfo.id)) {
            throw new Error('Invalid extension id');
        }
        extensionInfo.name = extensionInfo.name || extensionInfo.id;
        extensionInfo.blocks = extensionInfo.blocks || [];
        extensionInfo.targetTypes = extensionInfo.targetTypes || [];
        extensionInfo.blocks = extensionInfo.blocks.reduce((results, blockInfo) => {
            try {
                let result;
                switch (blockInfo) {
                case '---': // separator
                    result = '---';
                    break;
                default: // an ExtensionBlockMetadata object
                    result = this._prepareBlockInfo(serviceName, blockInfo);
                    break;
                }
                results.push(result);
            } catch (e) {
                // TODO: more meaningful error reporting
                log.error(`Error processing block: ${e.message}, Block:\n${JSON.stringify(blockInfo)}`);
            }
            return results;
        }, []);
        extensionInfo.menus = extensionInfo.menus || {};
        extensionInfo.menus = this._prepareMenuInfo(serviceName, extensionInfo.menus);
        return extensionInfo;
    }

    /**
     * Prepare extension menus. e.g. setup binding for dynamic menu functions.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {Array.<MenuInfo>} menus - the menu defined by the extension.
     * @returns {Array.<MenuInfo>} - a menuInfo object with all preprocessing done.
     * @private
     */
    _prepareMenuInfo (serviceName, menus) {
        const menuNames = Object.getOwnPropertyNames(menus);

        // `makeGetItemsShim` is like `bind` except that it explicitly doesn't bind `this`
        const makeGetItemsShim = (serviceObject, menuItemFunctionName) => {
            const extensionManager = this;
            return function () {
                // scratch-blocks passes the menu as `this` when calling a menu's `items` function
                const scratchBlocksMenuObject = this; // eslint-disable-line no-invalid-this
                return extensionManager._getExtensionMenuItems(
                    serviceObject, menuItemFunctionName, scratchBlocksMenuObject);
            };
        };

        for (let i = 0; i < menuNames.length; i++) {
            const menuName = menuNames[i];
            let menuInfo = menus[menuName];

            // If the menu description is in short form (items only) then normalize it to general form: an object with
            // its items listed in an `items` property.
            if (!menuInfo.items) {
                menuInfo = {
                    items: menuInfo
                };
                menus[menuName] = menuInfo;
            }
            // If `items` is a string, it should be the name of a function in the extension object. Calling the
            // function should return an array of items to populate the menu when it is opened.
            if (typeof menuInfo.items === 'string') {
                const menuItemFunctionName = menuInfo.items;
                const serviceObject = dispatch.services[serviceName];
                menuInfo.items = makeGetItemsShim(serviceObject, menuItemFunctionName);
            }
        }
        return menus;
    }

    /**
     * Fetch the items for a particular extension menu, providing the target ID for context.
     * @param {object} extensionObject - the extension object providing the menu.
     * @param {string} menuItemFunctionName - the name of the menu function to call.
     * @param {object} scratchBlocksMenuObject - the scratch-blocks menu object, for access to its current state.
     * @returns {Array} menu items ready for scratch-blocks.
     * @private
     */
    _getExtensionMenuItems (extensionObject, menuItemFunctionName, scratchBlocksMenuObject) {
        // Fetch the items appropriate for the target currently being edited. This assumes that menus only
        // collect items when opened by the user while editing a particular target.
        const editingTarget = this.runtime.getEditingTarget() || this.runtime.getTargetForStage();
        const editingTargetID = editingTarget ? editingTarget.id : null;
        const extensionMessageContext = this.runtime.makeMessageContextForTarget(editingTarget);

        // trim the menu state down to structured-copy-compatible properties that extensions might need
        const menuState = {
            selectedValue: scratchBlocksMenuObject.getValue(),
            sourceBlock: scratchBlocksMenuObject.sourceBlock_,
            state: scratchBlocksMenuObject
        };

        // TODO: Fix this to use dispatch.call when extensions are running in workers.
        const menuFunc = extensionObject[menuItemFunctionName];
        const menuItems = menuFunc.call(extensionObject, editingTargetID, menuState).map(
            item => {
                item = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof item) {
                case 'object':
                    return [
                        maybeFormatMessage(item.text, extensionMessageContext),
                        item.value
                    ];
                case 'string':
                    return [item, item];
                default:
                    return item;
                }
            });

        if (!menuItems || menuItems.length < 1) {
            console.warn(`Extension menu returned no items: ${menuItemFunctionName}`);
            return [''];
        }
        return menuItems;
    }

    /**
     * Apply defaults for optional block fields.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionBlockMetadata} blockInfo - the block info from the extension
     * @returns {ExtensionBlockMetadata} - a new block info object which has values for all relevant optional fields.
     * @private
     */
    _prepareBlockInfo (serviceName, blockInfo) {
        if (blockInfo.blockType === BlockType.XML) {
            blockInfo = Object.assign({}, blockInfo);
            blockInfo.xml = String(blockInfo.xml) || '';
            return blockInfo;
        }

        const isInputBlockType = type =>
            type === BlockType.REPORTER ||
            type === BlockType.BOOLEAN ||
            type === BlockType.ARRAY ||
            type === BlockType.VECTOR ||
            type === BlockType.OBJECT;
        const hasBranchCount = info => Number.isInteger(info.branchCount) && info.branchCount > 0;
        const isInlineLikeBlock = info => isInputBlockType(info.blockType) && hasBranchCount(info);

        blockInfo = Object.assign({}, {
            blockType: BlockType.COMMAND,
            terminal: false,
            blockAllThreads: false,
            arguments: {}
        }, blockInfo);

        if (blockInfo.blockType === BlockType.INLINE) {
            throw new Error('BlockType.INLINE has been removed; use branchCount on reporter/boolean/array/object blocks');
        }
        blockInfo.text = blockInfo.text || blockInfo.opcode;

        if (blockInfo.extendable) {
            const isBranchBlock =
                blockInfo.blockType === BlockType.CONDITIONAL ||
                blockInfo.blockType === BlockType.LOOP ||
                isInlineLikeBlock(blockInfo);
            if (isBranchBlock) {
                throw new Error('extendable is not supported for branch block types yet');
            }
            blockInfo.extendable = this._normalizeExtendableInfo(blockInfo.extendable, blockInfo.arguments, blockInfo.text);
            blockInfo.mutator = blockInfo.mutator || 'extension_extender';
        }

        if (blockInfo.customContextMenu && blockInfo.customContextMenu.length > 0) {
            // Replace all the string callback names of the context menu items
            // with the actual function call.
            blockInfo.customContextMenu = blockInfo.customContextMenu.map(contextMenuOption => {
                if (typeof contextMenuOption.callback === 'string') {
                    const callbackName = this._sanitizeID(contextMenuOption.callback);
                    contextMenuOption.callback = args =>
                        dispatch.call(serviceName, callbackName, args);
                }
                return contextMenuOption;
            });
        }

        switch (blockInfo.blockType) {
        case BlockType.EVENT:
            if (blockInfo.func) {
                log.warn(`Ignoring function "${blockInfo.func}" for event block ${blockInfo.opcode}`);
            }
            break;
        case BlockType.BUTTON:
            if (blockInfo.opcode) {
                log.warn(`Ignoring opcode "${blockInfo.opcode}" for button with text: ${blockInfo.text}`);
            }
            blockInfo.callFunc = () => {
                dispatch.call(serviceName, blockInfo.func);
            };
            break;
        case BlockType.LABEL:
            if (blockInfo.opcode) {
                log.warn(`Ignoring opcode "${blockInfo.opcode}" for label: ${blockInfo.text}`);
            }
            break;
        default: {
            if (!blockInfo.opcode) {
                throw new Error('Missing opcode for block');
            }

            const funcName = blockInfo.func || blockInfo.opcode;

            const getBlockInfo = blockInfo.isDynamic ?
                args => args && args.mutation && args.mutation.blockInfo :
                () => blockInfo;
            const callBlockFunc = (() => {
                if (dispatch._isRemoteService(serviceName)) {
                    return (args, util, realBlockInfo) =>
                        dispatch.call(serviceName, funcName, args, util, realBlockInfo)
                            .then(result => {
                                if (realBlockInfo &&
                                    isInlineLikeBlock(realBlockInfo) &&
                                    typeof result === 'undefined') {
                                    return '';
                                }
                                // Scratch is only designed to handle these types.
                                // If any other value comes in such as undefined, null, an object, etc.
                                // we'll convert it to a string to avoid undefined behavior.
                                if (
                                    typeof result === 'number' ||
                                    typeof result === 'string' ||
                                    typeof result === 'boolean'
                                ) {
                                    return result;
                                }
                                return `${result}`;
                            });
                }

                // avoid promise latency if we can call direct
                const serviceObject = dispatch.services[serviceName];
                if (!serviceObject[funcName]) {
                    // The function might show up later as a dynamic property of the service object
                    log.warn(`Could not find extension block function called ${funcName}`);
                }
                return (args, util, realBlockInfo) =>
                    serviceObject[funcName](args, util, realBlockInfo);
            })();

            const normalizeInlineReturn = (result, realBlockInfo) => {
                if (!realBlockInfo || !isInlineLikeBlock(realBlockInfo)) {
                    return result;
                }
                if (typeof result === 'undefined') {
                    return '';
                }
                return result;
            };

            blockInfo.func = (args, util) => {
                const realBlockInfo = getBlockInfo(args);
                // TODO: filter args using the keys of realBlockInfo.arguments? maybe only if sandboxed?
                const result = callBlockFunc(args, util, realBlockInfo);
                if (result && typeof result.then === 'function') {
                    return result.then(resolved => normalizeInlineReturn(resolved, realBlockInfo));
                }
                return normalizeInlineReturn(result, realBlockInfo);
            };
            break;
        }
        }

        return blockInfo;
    }

    _normalizeExtendableInfo (extendableInfo, blockArguments, blockText) {
        const argumentTypeToInputDefaults = {
            [ArgumentType.ANGLE]: {
                shadow: 'math_angle',
                field: 'NUM'
            },
            [ArgumentType.COLOR]: {
                shadow: 'colour_picker',
                field: 'COLOUR'
            },
            [ArgumentType.NUMBER]: {
                shadow: 'math_number',
                field: 'NUM'
            },
            [ArgumentType.STRING]: {
                shadow: 'text',
                field: 'TEXT'
            },
            [ArgumentType.BOOLEAN]: {
                check: 'Boolean'
            },
            [ArgumentType.ARRAY]: {
                check: 'Array'
            },
            [ArgumentType.VECTOR]: {
                shadow: 'math_vector2',
                field: 'VEC',
                check: ['Vector', 'Array', 'String']
            },
            [ArgumentType.POSITION]: {
                shadow: 'math_position',
                field: 'POS',
                check: ['Vector', 'Array', 'String']
            },
            [ArgumentType.OBJECT]: {
                check: 'Object'
            },
            [ArgumentType.MATRIX]: {
                shadow: 'matrix',
                field: 'MATRIX'
            },
            [ArgumentType.NOTE]: {
                shadow: 'note',
                field: 'NOTE'
            },
            [ArgumentType.COSTUME]: {
                shadow: 'looks_costume',
                field: 'COSTUME'
            },
            [ArgumentType.SOUND]: {
                shadow: 'sound_sounds_menu',
                field: 'SOUND_MENU'
            },
            [ArgumentType.PARAMETER]: {
                shadow: 'argument_reporter_string_number',
                field: 'VALUE'
            }
        };

        const resolveArgumentDefinitions = (argumentId, options) => {
            const opts = Object.assign({includeArgumentLabel: true}, options);
            const argumentInfo = (blockArguments && blockArguments[argumentId]) || null;
            if (!argumentInfo || typeof argumentInfo !== 'object') {
                throw new Error(`Unknown extendable argument: ${String(argumentId)}`);
            }

            const definitions = [];
            const label = opts.includeArgumentLabel && typeof argumentInfo.label === 'string' ? argumentInfo.label : null;
            const includeValue = typeof opts.includeValue === 'boolean' ? opts.includeValue : !label;
            if (label) {
                definitions.push({
                    type: 'input_dummy',
                    fieldLabel: label
                });
            }

            const defaults = argumentTypeToInputDefaults[argumentInfo.type] || {};
            const canCreateValueInput = argumentInfo.type &&
                argumentInfo.type !== ArgumentType.LABEL &&
                argumentInfo.type !== ArgumentType.IMAGE;

            if (canCreateValueInput && includeValue) {
                const hasTextDefinition = typeof argumentInfo.text !== 'undefined';
                const shadow = hasTextDefinition ? 'shadow_label' : (defaults.shadow || null);
                const field = hasTextDefinition ? 'TEXT' : (defaults.field || null);
                const defaultValue = hasTextDefinition ? String(argumentInfo.text) : null;
                definitions.push({
                    type: 'input_value',
                    argument: argumentId,
                    shadow,
                    field,
                    check: defaults.check || null,
                    defaultValue
                });
            } else if (!label) {
                const fallbackLabel = typeof argumentInfo.defaultValue === 'string' ? argumentInfo.defaultValue : argumentId;
                definitions.push({
                    type: 'input_dummy',
                    fieldLabel: fallbackLabel
                });
            }

            return definitions;
        };

        const normalizeTextSegment = segment => {
            if (typeof segment !== 'string') {
                return '';
            }
            return segment.replace(/\s+/g, ' ').trim();
        };

        const resolveTextStarts = () => {
            const textLines = Array.isArray(blockText) ? blockText : [blockText];
            const starts = [];
            for (const line of textLines) {
                if (typeof line !== 'string') {
                    continue;
                }

                const placeholderPattern = /\[([^\[\]]+)\]/g;
                let cursor = 0;
                let match;
                while ((match = placeholderPattern.exec(line)) !== null) {
                    const leadingText = normalizeTextSegment(line.slice(cursor, match.index));
                    if (leadingText) {
                        starts.push({
                            type: 'input_dummy',
                            fieldLabel: leadingText
                        });
                    }

                    const argumentId = match[1];
                    starts.push(...resolveArgumentDefinitions(argumentId, {
                        includeArgumentLabel: false,
                        includeValue: true
                    }));
                    cursor = match.index + match[0].length;
                }

                const trailingText = normalizeTextSegment(line.slice(cursor));
                if (trailingText) {
                    starts.push({
                        type: 'input_dummy',
                        fieldLabel: trailingText
                    });
                }
            }
            return starts;
        };

        const resolveDefinitionSpecs = definitionSpec => {
            if (typeof definitionSpec === 'string') {
                return resolveArgumentDefinitions(definitionSpec);
            }

            if (!definitionSpec || typeof definitionSpec !== 'object') {
                throw new Error(`Invalid extendable definition: ${String(definitionSpec)}`);
            }

            if (typeof definitionSpec.argument === 'string') {
                const resolveOptions = {};
                if (typeof definitionSpec.includeValue === 'boolean') {
                    resolveOptions.includeValue = definitionSpec.includeValue;
                }
                if (typeof definitionSpec.includeArgumentLabel === 'boolean') {
                    resolveOptions.includeArgumentLabel = definitionSpec.includeArgumentLabel;
                }
                const resolved = resolveArgumentDefinitions(definitionSpec.argument, resolveOptions);
                const overrides = Object.assign({}, definitionSpec);
                delete overrides.argument;
                delete overrides.includeValue;
                delete overrides.includeArgumentLabel;

                if (Object.keys(overrides).length > 0) {
                    const targetIndex = resolved.findIndex(def => def.type !== 'input_dummy');
                    const indexToPatch = targetIndex >= 0 ? targetIndex : (resolved.length - 1);
                    resolved[indexToPatch] = Object.assign({}, resolved[indexToPatch], overrides);
                }

                return resolved;
            }

            return [definitionSpec];
        };

        const normalizeDefinitions = definitions => {
            if (!Array.isArray(definitions)) {
                return [];
            }

            const expandedDefinitions = [];
            for (const definitionSpec of definitions) {
                expandedDefinitions.push(...resolveDefinitionSpecs(definitionSpec));
            }

            return expandedDefinitions.map(definition => {
                const mapped = Object.assign({}, definition);
                const rawType = typeof mapped.type === 'string' ? mapped.type.toLowerCase() : mapped.type;
                if (rawType === 'value' || rawType === 'input_value') {
                    mapped.type = 'input_value';
                } else if (rawType === 'dummy' || rawType === 'input_dummy') {
                    mapped.type = 'input_dummy';
                } else if (rawType === 'statement' || rawType === 'input_statement') {
                    mapped.type = 'input_statement';
                } else {
                    throw new Error(`Invalid extendable input type: ${String(mapped.type)}`);
                }

                mapped.shadow = typeof mapped.shadow === 'string' ? mapped.shadow : null;
                mapped.field = (typeof mapped.field === 'string' || mapped.field === null) ? mapped.field : null;
                mapped.fieldLabel = typeof mapped.fieldLabel === 'string' ? mapped.fieldLabel : null;
                if (mapped.type === 'input_dummy' && !mapped.fieldLabel && mapped.field) {
                    mapped.fieldLabel = mapped.field;
                }
                mapped.check = (typeof mapped.check === 'string' || mapped.check === null) ? mapped.check : null;
                mapped.transient = Boolean(mapped.transient);
                mapped.forceNewRow = Boolean(mapped.forceNewRow);
                return mapped;
            });
        };

        const textStarts = resolveTextStarts();

        const normalized = {
            starts: [
                ...normalizeDefinitions(textStarts),
                ...normalizeDefinitions(extendableInfo.starts)
            ],
            proceeds: normalizeDefinitions(extendableInfo.proceeds),
            ends: normalizeDefinitions(extendableInfo.ends),
            collapse: Boolean(extendableInfo.collapse),
            minProceedGroups: Number.isInteger(extendableInfo.minProceedGroups) && extendableInfo.minProceedGroups >= 0 ?
                extendableInfo.minProceedGroups : 1,
            initialExtendCount: Number.isInteger(extendableInfo.initialExtendCount) && extendableInfo.initialExtendCount >= 0 ?
                extendableInfo.initialExtendCount : 0
        };

        if (normalized.starts.length === 0 && normalized.proceeds.length === 0 && normalized.ends.length === 0) {
            throw new Error('extendable must define at least one input in starts, proceeds, or ends');
        }

        return normalized;
    }

    getExtensionURLs () {
        const extensionURLs = {};
        for (const [extensionId, serviceName] of this._loadedExtensions.entries()) {
            // Service names for extension workers are in the format "extension.WORKER_ID.EXTENSION_ID"
            const workerId = +serviceName.split('.')[1];
            const extensionURL = this.workerURLs[workerId];
            if (typeof extensionURL === 'string') {
                extensionURLs[extensionId] = extensionURL;
            }
        }
        return extensionURLs;
    }

    isExtensionURLLoaded (url) {
        return Object.values(this.workerURLs).includes(url);
    }
}

ExtensionManager.exports = {
    SecurityManager,

    external_EwEwEww: () => require('./tw-external'),

    l10n: () => require('./tw-l10n'),
    defineMessages: () => require('./define-messages'),
    defaultExtensionUrls: () => require('./tw-default-extension-urls'),
    extensionAPIcommon: () => require('./tw-extension-api-common'),
    extensionAPIusb: () => require('./usb-unsandboxed-object'),

    scratchXutilities: () => require('./tw-scratchx-utilities'),
    scratchXcompatibilityLayer: () => require('./tw-scratchx-compatibility-layer'),
    jqueryShim: () => require('./tw-jquery-shim'),
    extensionWorkerContext: () => require('./tw-extension-worker-context'),
    ExtensionWorker: () => require('./extension-worker'),
    IFrameExtensionWorker: () => require('./tw-iframe-extension-worker'),
    unsandboxedExtensionRunner: () => require('./tw-unsandboxed-extension-runner'),

    ArgumentType: () => require('./argument-type'),
    BlockShape: () => require('./block-shape'),
    BlockType: () => require('./block-type'),
    ContextMenuContext: () => require('./context-menu-context'),
    ReporterScope: () => require('./reporter-scope'),
    TargetType: () => require('./target-type')
};

module.exports = ExtensionManager;
