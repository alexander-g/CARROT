import { 
    run_backend_as_subprocess, 
    wait_until_port_available,
    HARDCODED_HOST,
    HARDCODED_PORT,
    HARDCODED_URL,
} from "./util.ts"
import { CARROT_Result, CARROT_RemoteBackend } from "../../frontend/lib/carrot_detection.ts"
import { 
    CARROT_SettingsHandler, 
    CARROT_Settings,
} from "../../frontend/lib/carrot_settings.ts";

import { asserts, path } from "../testcases_deno/dep.ts"



const IMAGEPATH0: string = path.fromFileUrl(import.meta.resolve('../testcases/assets/ELD_QURO_635A_3_crop.jpg'))





Deno.test('process-basics-e2e',  async (t:Deno.TestContext) => {

    let available_cellmodels:string[] = []
    let available_ringmodels:string[] = []

    // on ci (and in general), need to download models first
    await run_backend_as_subprocess( async () => {
        await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)

        const handler = new CARROT_SettingsHandler(HARDCODED_URL)
        const settingsresponse = await handler.load()
        asserts.assertNotInstanceOf(settingsresponse, Error)

        available_cellmodels = 
            settingsresponse.available_models.cells.map(info => info.name)
        available_ringmodels = 
            settingsresponse.available_models.treerings.map(info => info.name)

        asserts.assertGreater(available_cellmodels.length, 0)
        asserts.assertGreater(available_ringmodels.length, 0)

        // download all models via .store()
        for(const cellmodel of available_cellmodels) {
            console.log(cellmodel)
            const status = await handler.store({
                active_models:{
                    cells:     cellmodel,
                    treerings: 'ignore-because-treerings-not-enabled',
                },

                cells_enabled:     true,
                treerings_enabled: false,
                micrometer_factor: 2.77,
            })
            asserts.assertNotInstanceOf(status, Error)
        }
        for(const ringmodel of available_ringmodels) {
            console.log(ringmodel)
            const status = await handler.store({
                active_models:{
                    cells:     'ignore-because-cells-not-enabled',
                    treerings: ringmodel,
                },

                cells_enabled:     false,
                treerings_enabled: true,
                micrometer_factor: 2.77,
            })
            asserts.assertNotInstanceOf(status, Error)
        }
    } )


    // process every setting combination
    for(const combo of [
        {cells_enabled: true,  treerings_enabled: false},
        {cells_enabled: false, treerings_enabled: true},
        {cells_enabled: true,  treerings_enabled: true},
    ]) {
        await t.step(
            `cells-${combo.cells_enabled}-rings-${combo.treerings_enabled}`,
            async () => {
            
            await run_backend_as_subprocess( async () => {
                await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)
        
                const settings: CARROT_Settings = {
                    cells_enabled:     combo.cells_enabled,
                    treerings_enabled: combo.treerings_enabled,
                    micrometer_factor: 2.77,
                    active_models: {
                        cells:     available_cellmodels[0]!, 
                        treerings: available_ringmodels[0]!
                    }
                }
        
                await test_processing(settings)
            } )
        })
    }

    // process with every remaining model to make sure they work
    for(const cellmodel of available_cellmodels.slice(1)) {
        await t.step(`remaining cells model ${cellmodel}`, async () => {
            await run_backend_as_subprocess( async () => {
                await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)
        
                const settings: CARROT_Settings = {
                    cells_enabled:     true,
                    treerings_enabled: false,
                    micrometer_factor: 2.77,
                    active_models: {
                        cells:     cellmodel, 
                        treerings: 'ignore-because-treerings-disabled'
                    }
                }
        
                await test_processing(settings)
            } )
        })
    }
    for(const ringmodel of available_ringmodels.slice(1)) {
        await t.step(`remaining treering model ${ringmodel}`, async () => {
            await run_backend_as_subprocess( async () => {
                await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)
        
                const settings: CARROT_Settings = {
                    cells_enabled:     false,
                    treerings_enabled: true,
                    micrometer_factor: 2.77,
                    active_models: {
                        treerings: ringmodel, 
                        cells:     'ignore-because-cells-disabled'
                    }
                }
        
                await test_processing(settings)
            } )
        })
    }
})



async function test_processing(settings:CARROT_Settings) {
    // currently required, but duplicate with above
    const handler = new CARROT_SettingsHandler(HARDCODED_URL)
    const statusload = await handler.load()
    asserts.assertNotInstanceOf(statusload, Error)
    const statusstore = await handler.store(settings)
    asserts.assertNotInstanceOf(statusstore, Error)

    const filebytes = Deno.readFileSync(IMAGEPATH0)
    const file = new File([filebytes], 'file.jpg')

    const backend = new CARROT_RemoteBackend(CARROT_Result, settings, HARDCODED_URL)
    const result = await backend.process(file)
    asserts.assertEquals(result.status, 'processed')

    if(settings.cells_enabled && settings.treerings_enabled) {
        asserts.assert('cells' in result.data)
        asserts.assertGreater(result.data.cells.length, 0)
        asserts.assertEquals(result.data.px_per_um, settings.micrometer_factor)
    }
    if(settings.treerings_enabled) {
        asserts.assert('treerings' in result.data)
        asserts.assertGreater(result.data.treerings.length, 0)
        asserts.assertEquals(result.data.px_per_um, settings.micrometer_factor)
    }
    if(settings.cells_enabled)
        asserts.assert('cellmap' in result.data)
}
