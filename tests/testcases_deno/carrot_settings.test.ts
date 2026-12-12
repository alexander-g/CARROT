import { 
    CARROT_SettingsHandler, 
    CARROT_Settings,
} from "../../frontend/lib/carrot_settings.ts";
import { asserts } from "./dep.ts"





Deno.test('cold-start-settings', {permissions:{net:[]}}, () => {
    const handler = new CARROT_SettingsHandler('IGNORE')

    const full_response = {
        "available_models": {
          "cells": [],
          "sam": [],
          "treerings": []
        },
        "settings": {
          "active_models": {
            "cells": null,
            "treerings": null
          },
          "cells_enabled": true,
          "ignore_buffer_px": 8,
          "micrometer_factor": 1.5,
          "treerings_enabled": true
        }
      }
      

    const ok = handler._validate_settings(full_response.settings)
    asserts.assertNotEquals(ok, null)

})


