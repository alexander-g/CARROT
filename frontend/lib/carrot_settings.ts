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
        'angiosperm-thinsection-vessels': 'https://huggingface.co/carrot-qwa/angiosperm-vessels/resolve/v2026-12-27/angiosperm-vessels.carrot.pt.zip',
        'chalked-surface-vessels':        'https://huggingface.co/carrot-qwa/chalked-vessels/resolve/v2026-12-12/chalked-vessels.carrot.pt.zip'
    }, 
    treerings: {
        'angiosperm-thinsection-treerings': 'https://huggingface.co/carrot-qwa/angiosperm-treerings/resolve/v2026-12-27/angiosperm-treerings.carrot.pt.zip',
        'chalked-surface-treerings':        'https://huggingface.co/carrot-qwa/chalked-treerings/resolve/v2026-12-12/chalked-treerings.carrot.pt.zip'
    }
}



export class CARROT_SettingsHandler 
extends base.settings.RemoteSettingsHandler<CARROT_Settings>{
    override _validate_settings(x:unknown): CARROT_Settings | null {
        if(base.util.is_object(x)
        && base.util.has_property_of_type(x, 'active_models', validate_active_models)
        && base.util.has_boolean_property(x, 'treerings_enabled')
        && base.util.has_boolean_property(x, 'cells_enabled')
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

    #downloaded_cellmodels:     string[] = []
    #downloaded_treeringmodels: string[] = []

    override async store(
        settings:     CARROT_Settings, 
        progress_cb?: (status:{percent:number, message:string}) => void
    ): Promise<true | Error> {
        if(settings.active_models.cells == undefined)
            return new Error('No cell model selected')
        if(settings.active_models.treerings == undefined)
            return new Error('No treering model selected')

        if(settings.cells_enabled) {
            const new_downloaded: string[]|Error = await ensure_model_on_backend(
                'cells',
                settings.active_models.cells,
                this.#downloaded_cellmodels,
                this.base_url,
                progress_cb,
            )
            if(new_downloaded instanceof Error)
                return new_downloaded as Error

            this.#downloaded_cellmodels = new_downloaded
        }

        if(settings.treerings_enabled) {
            const new_downloaded: string[]|Error = await ensure_model_on_backend(
                'treerings',
                settings.active_models.treerings,
                this.#downloaded_treeringmodels,
                this.base_url,
                progress_cb,
            )
            if(new_downloaded instanceof Error)
                return new_downloaded as Error

            this.#downloaded_treeringmodels = new_downloaded
        }

        settings = unset_models_if_disabled(settings)
        return super.store(settings)
    }
}


function unset_models_if_disabled(settings:CARROT_Settings): CARROT_Settings {
    if(!settings.cells_enabled)
        settings.active_models.cells = undefined
    if(!settings.treerings_enabled)
        settings.active_models.treerings = undefined

    return settings
}



function validate_active_models(x:unknown): CARROT_ActiveModels|null {
    if(base.util.is_object(x)
    && (
        !('cells' in x) 
        || base.util.has_property_of_type(x, 'cells', validate_string_or_null) )
    && (
        !('treerings' in x) 
        || base.util.has_property_of_type(x, 'treerings', validate_string_or_null))){
        
        return {cells:undefined, treerings:undefined, ...x}
    }
    else return null;
}

export function validate_available_models(x:unknown): CARROT_AvailableModels|null {
    if(base.util.is_object(x)
    && base.util.has_property_of_type(x, 'cells', base.settings.validate_model_info_array)
    && base.util.has_property_of_type(x, 'treerings', base.settings.validate_model_info_array)) {
        return x;
    }
    else return null;
}


function validate_string_or_null(x:unknown): string|undefined|null {
    if(base.util.is_string(x))
        return x
    if(x == null)
        return undefined
    else return null
}


/** Input [0...inf) => [0..1), approaching 1 but never reaching it */
function approach_one(x:number): number {
    return x / (1 + x)
}


/** Download model from remote server and upload to flask backend,
 * if not already present locally. */
export async function ensure_model_on_backend(
    modeltype:    CARROT_ModelTypes,
    modelname:    string,
    downloaded:   readonly string[],
    upload_url:   string = '',
    progress_cb?: (status: {percent: number, message: string}) => void,
): Promise<string[] | Error> {
    if(downloaded.includes(modelname))
        return downloaded as string[]
    // skip newly-trained-not-yet-saved models
    if (modelname === '')
        return downloaded as string[]

    const url: string | undefined = HARDCODED_CARROT_PTZIP_URLS[modeltype][modelname]
    if (url == undefined)
        return new Error(`No url for model ${modelname}`)

    const modelfile: File | Error = await base.util.fetch_with_progress(
        new URL(url),
        (s) => progress_cb?.({
            percent: 
                s.total 
                ? (s.received / s.total) * 100 
                : approach_one(s.received / 10e6) * 100,
            message: `Downloading model ${modelname}`,
        }),
    )
    if(modelfile instanceof Error)
        return modelfile

    if(upload_url != '' && !upload_url.endsWith('/'))
        upload_url = upload_url + '/'

    const res: Response | Error = await base.util.upload_file_no_throw(
        modelfile,
        `${upload_url}upload_model/${modeltype}/${modelname}.pt.zip`,
    )
    if (res instanceof Error)
        return res

    const new_downloaded:string[] = [...downloaded, modelname]
    return new_downloaded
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