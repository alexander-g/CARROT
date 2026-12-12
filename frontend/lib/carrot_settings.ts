import { base } from "../dep.ts"



export const HARDCODED_MIN_PX_PER_UM =  0.1
export const HARDCODED_MAX_PX_PER_UM = 10.0


export type CARROT_ModelTypes   = 'cells'|'treerings';
export type CARROT_ActiveModels = base.settings.ActiveModels<CARROT_ModelTypes>;
export type CARROT_Settings     = base.settings.Settings<CARROT_ModelTypes> & {
    cells_enabled:     boolean;
    treerings_enabled: boolean;
    //ignore_buffer_px:  number;
    micrometer_factor: number;
}
export type CARROT_AvailableModels = 
    base.settings.AvailableModels<CARROT_Settings>


export const HARDCODED_CARROT_PTZIP_URLS: {[K in CARROT_ModelTypes]:Record<string,string>} = {
    cells : {
        'angiosperm-vessels': 'https://huggingface.co/carrot-qwa/angiosperm-vessels/resolve/v2026-11-04/angiosperm-vessels.carrot.pt.zip',
        'chalked-vessels':    'https://huggingface.co/carrot-qwa/chalked-vessels/resolve/v2026-12-12/chalked-vessels.carrot.pt.zip'
    }, 
    treerings: {
        'angiosperm-treerings': 'https://huggingface.co/carrot-qwa/angiosperm-treerings/resolve/v2026-10-12/angiosperm-treerings.carrot.pt.zip',
        'chalked-treerings':    'https://huggingface.co/carrot-qwa/chalked-treerings/resolve/v2026-12-12/chalked-treerings.carrot.pt.zip'
    }
}



export class CARROT_SettingsHandler 
extends base.settings.RemoteSettingsHandler<CARROT_Settings>{
    override _validate_settings(x:unknown): CARROT_Settings | null {
        if(base.util.is_object(x)
        && base.util.has_property_of_type(x, 'active_models', validate_active_models)
        && base.util.has_boolean_property(x, 'treerings_enabled')
        && base.util.has_boolean_property(x, 'cells_enabled')
        //&& base.util.has_number_property(x, 'ignore_buffer_px')
        && base.util.has_number_property(x, 'micrometer_factor')) {
            return x;
        } 
        else return null
    }

    override _validate_available_models(raw:unknown): CARROT_AvailableModels|null{
        return validate_available_models(raw)
    }

    override async load(): Promise<Error | base.settings.SettingsResponse<CARROT_Settings>> {
        const loaded: base.settings.SettingsResponse<CARROT_Settings>|Error = 
            await super.load()
        if(loaded instanceof Error)
            return loaded as Error
        

        // already downloaded models
        const available_cellmodels:string[] = 
            loaded.available_models.cells.map(info => info.name)
        // additional models that can be downloaded
        const pretrained_cellmodels:string[] = 
            Object.keys(HARDCODED_CARROT_PTZIP_URLS.cells)
        // add pretrained models to the list for user to choose from
        for(const pretrained_cell_model of pretrained_cellmodels)
            if(!available_cellmodels.includes(pretrained_cell_model))
                loaded.available_models.cells.push({name:pretrained_cell_model})
        
        // already downloaded models
        const available_ringmodels:string[] =
            loaded.available_models.treerings.map(info => info.name)
        // additional models that can be downloaded
        const pretrained_ringmodels:string[] = 
            Object.keys(HARDCODED_CARROT_PTZIP_URLS.treerings)
        // add pretrained models to the list for user to choose from
        for(const pretrained_ring_model of pretrained_ringmodels)
            if(!available_ringmodels.includes(pretrained_ring_model))
                loaded.available_models.treerings.push({name:pretrained_ring_model})

        this.#downloaded_cellmodels = available_cellmodels
        this.#downloaded_treeringmodels = available_ringmodels

        return loaded
    }

    #downloaded_cellmodels:string[]     = []
    #downloaded_treeringmodels:string[] = []

    override async store(
        settings:     CARROT_Settings, 
        progress_cb?: (status:{percent:number, message:string}) => void
    ): Promise<true | Error> {
        if(settings.cells_enabled
        // if selected model is already downloaded, skip
        && !this.#downloaded_cellmodels.includes(settings.active_models.cells)
        ) {
            const modelname:string = settings.active_models.cells

            // if selected model not in URL list above, error
            const url:string|undefined = HARDCODED_CARROT_PTZIP_URLS.cells[modelname]
            if( url == undefined )
                return new Error(`No url for model ${modelname}`)

            const modelfile: File|Error = 
                await base.util.fetch_with_progress(new URL(url), (status) => {
                    const percent:number = status.received / status.total! * 100
                    progress_cb?.({percent, message:`Downloading ${modelname}`})
                })
            if(modelfile instanceof Error)
                return modelfile as Error

            const status: Response|Error = await base.util.upload_file_no_throw(
                modelfile, 
                this.base_url + `upload_model/cells/${modelname}.pt.zip`
            )
            if(status instanceof Error)
                return status as Error
        }

        if(settings.treerings_enabled
        // if selected model is already downloaded, skip
        && !this.#downloaded_treeringmodels.includes(settings.active_models.treerings)
        ) {
            const modelname:string = settings.active_models.treerings

            // if selected model not in URL list above, error
            const url:string|undefined = 
                HARDCODED_CARROT_PTZIP_URLS.treerings[modelname]
            if( url == undefined )
                return new Error(`No url for model ${modelname}`)


            const modelfile: File|Error = 
                await base.util.fetch_with_progress(new URL(url), (status) => {
                    const percent:number = status.received / status.total! * 100
                    progress_cb?.({percent, message:`Downloading ${modelname}`})
                })
            if(modelfile instanceof Error)
                return modelfile as Error

            const status: Response|Error = await base.util.upload_file_no_throw(
                modelfile, 
                this.base_url + `upload_model/treerings/${modelname}.pt.zip`
            )
            if(status instanceof Error)
                return status as Error
        }

        return super.store(settings)
    }
}


function validate_active_models(x:unknown): CARROT_ActiveModels|null {
    if(base.util.is_object(x)
    && base.util.has_property_of_type(x, 'cells', base.util.validate_string)
    && base.util.has_property_of_type(x, 'treerings', base.util.validate_string)){
        return x;
    }
    else return null;
}

export function validate_available_models(x:unknown): CARROT_AvailableModels|null {
    if(base.util.is_object(x)
    && base.util.has_property_of_type(x, 'cells', base.settings.validate_model_info_array)
    && base.util.has_property_of_type(x, 'treerings', base.settings.validate_model_info_array)
    //&& base.util.has_property_of_type(x, 'sam', base.settings.validate_model_info_array)
    ) {
        return x;
    }
    else return null;
}



export 
class CARROT_WebSettingsHandler extends base.settings.SettingsHandler<CARROT_Settings> {
    override async store(settings: CARROT_Settings): Promise<true | Error> {
        return true
    }

    override async load(): Promise<Error | base.settings.SettingsResponse<CARROT_Settings>> {
        return {
            available_models: {
                cells:     [{name:'angiosperm-vessels'}],
                treerings: [{name:'angiosperm-treerings'}],
            },
            settings: {
                active_models: {cells:'angiosperm-vessels', treerings:'angiosperm-treerings'},
                cells_enabled:     true,
                treerings_enabled: true,
                micrometer_factor: 2.0,
            }
        }
    }
}