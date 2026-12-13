import { 
    run_backend_as_subprocess, 
    wait_until_port_available,
    HARDCODED_HOST,
    HARDCODED_PORT,
    HARDCODED_URL,
} from "./util.ts"
import { CARROT_SettingsHandler} from "../../frontend/lib/carrot_settings.ts";

import { asserts} from "../testcases_deno/dep.ts"



Deno.test('settings-basics-e2e', async () => {
    await run_backend_as_subprocess( async () => {
        await wait_until_port_available(HARDCODED_HOST, HARDCODED_PORT, 60*1000)

        const handler = new CARROT_SettingsHandler(HARDCODED_URL)
        const settingsresponse = await handler.load()
        asserts.assertNotInstanceOf(settingsresponse, Error)
    } )
})
