import { 
    run_backend_as_subprocess, 
    wait_until_port_available,
    HARDCODED_HOST,
    HARDCODED_PORT,
    HARDCODED_URL,
} from "./util.ts"
import { fetch_no_throw  } from "../../base/frontend/ts/util.ts"
import { CARROT_Result, CARROT_RemoteBackend } from "../../frontend/lib/carrot_detection.ts"
import { 
    CARROT_SettingsHandler, 
    CARROT_Settings,
    HARDCODED_CARROT_PTZIP_URLS,
} from "../../frontend/lib/carrot_settings.ts";
import { EXAMPLE_IMAGES } from '../../frontend/components/LandingScreen.tsx'

import { asserts, path } from "../testcases_deno/dep.ts"



const IMAGEPATH0: string = path.fromFileUrl(import.meta.resolve('../testcases/assets/ELD_QURO_635A_3_crop.jpg'))



Deno.test('index-basics', {permissions:{net: ["127.0.0.1"], run:'inherit'}}, async () => {
    await run_backend_as_subprocess( async () => {
        await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)

        const response0: Response|Error = 
            await fetch_no_throw(`${HARDCODED_URL}`)
        asserts.assertNotInstanceOf(response0, Error)

        const html: string = await response0.text()
        asserts.assertStringIncludes(html, '<html>')
        asserts.assertStringIncludes(html, 'CARROT')

        const urls_in_html: string[] = extract_external_urls_from_html(html)
        for(const urlstring of urls_in_html) {
            const url = new URL(urlstring, HARDCODED_URL)
            const response1: Response|Error = await fetch_no_throw(url)

            asserts.assertNotInstanceOf(response1, Error, `Could not fetch ${url} (${response1})`)
            asserts.assertGreater( (await response1.bytes()).length, 0 )
        }
    })
})



export function extract_external_urls_from_html(html: string): string[] {
    const urls = new Set<string>()
    const re = /<(?:script|img|link|iframe|source|audio|video|embed|object|a|use)\b[^>]*?\b(?:src|href|xlink:href|data|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(html))) {
        const url = m[1] ?? m[2] ?? m[3]
        if (url && !/^\s*(?:javascript:|data:|#)/i.test(url)) 
            urls.add(url)
    }
    return [...urls]
}






Deno.test('settings-basics-e2e', async () => {
    await run_backend_as_subprocess( async () => {
        await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)

        const handler = new CARROT_SettingsHandler(HARDCODED_URL)
        const settingsresponse = await handler.load()
        asserts.assertNotInstanceOf(settingsresponse, Error)
    } )
})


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
            console.log(status)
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

// to make sure urls are still valid
Deno.test('fetch-example-images', async () => {
    for(const item of EXAMPLE_IMAGES) {
        console.log(item.title, item.full_url)
        const response: Response|Error = await fetch_no_throw(item.full_url)
        asserts.assertNotInstanceOf(response, Error)
        // to avoid resource leaks
        await response.body?.cancel()
    }
})

// to make sure urls are still valid
Deno.test('make-sure-models-for-example-images-are-in-pretrained', async () => {
        
    asserts.assertArrayIncludes(
        Object.keys(HARDCODED_CARROT_PTZIP_URLS.cells), 
        EXAMPLE_IMAGES.map(item => item.settings.active_models.cells)
    )
    asserts.assertArrayIncludes(
        Object.keys(HARDCODED_CARROT_PTZIP_URLS.treerings), 
        EXAMPLE_IMAGES.map(item => item.settings.active_models.treerings)
    )

    const all_entries:[string,string][] = 
        Object.entries(HARDCODED_CARROT_PTZIP_URLS.cells)
        .concat(Object.entries(HARDCODED_CARROT_PTZIP_URLS.treerings))
    
        // also make sure they are tagged, not a branch
    for(const [name, url] of all_entries ) {
        asserts.assert(
            url.startsWith('https://huggingface.co'), 
            'this test assumes hugginface urls, adapt if other services are used in the future'
        )

        const tag_or_branch:string|undefined = url.split('/').reverse()[1]
        asserts.assertExists(tag_or_branch)
        asserts.assert(tag_or_branch.startsWith('v'))
        const [year, month, day] = tag_or_branch.slice(1).split("-").map(Number);
        asserts.assertGreater(year, 2020)
        asserts.assertLess(year, 2999)   // humans are extinct by then anyway
        asserts.assertGreater(month, 0)
        asserts.assertLess(month, 13)
        asserts.assertGreater(day, 0)
        asserts.assertLess(day, 32)
    }

    // download to make sure they still exist
    for(const [name, url] of all_entries) {
        console.log('Downloading:', name, url)
        const response: Response|Error = await fetch_no_throw(url)
        asserts.assertNotInstanceOf(response, Error)
        // to avoid resource leaks
        await response.body?.cancel()
    }
})
