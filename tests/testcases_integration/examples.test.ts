import { fetch_no_throw  } from "../../base/frontend/ts/util.ts"
import { HARDCODED_CARROT_PTZIP_URLS} from "../../frontend/lib/carrot_settings.ts";
import { EXAMPLE_IMAGES } from '../../frontend/components/LandingScreen.tsx'

import { asserts} from "../testcases_deno/dep.ts"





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
