import { base, Signal, signals, JSX, preact } from "../dep.ts"
import { CARROT_State, is_unfinished }  from "./state.ts"
import { 
    CARROT_Result, 
    CARROT_Data,
    CARROT_Backend,
    UnfinishedCARROT_Result,
    _zip_into_treerings,
    type AoIRect,
    type Sam3Output,
} from "../lib/carrot_detection.ts"
import { TreeringsSVGOverlay } from "./TreeringsSVGOverlay.tsx"
import * as onnx_sam           from "../lib/onnx_sam.ts"
import { CURSORS_B64, base64_to_uint8 }   from "./cursors.ts"
import { 
    CARROT_ModelTypes, 
    CARROT_AvailableModels, 
} from "../lib/carrot_settings.ts";
import { MenuButton, MenuDivider, MenuSlider } from './menu_items.tsx'


export 
class CARROT_DetectionTab extends base.detectiontab.DetectionTab<CARROT_State> {
    override resultclass() {
        return CARROT_Result;
    }

    override file_table_content() {
        return create_CARROT_Content(this.props.appstate.$available_models);
    }
}



type DrawingMode = 'brush' | 'erase' | 'sam' | 'sam3';
type Box   = base.boxes.Box;
type Point = base.util.Point;
type ImageSize = base.util.ImageSize;

type CARROT_EditingMode = CARROT_ModelTypes | 'aoi' | null;


type GenericBackend = base.files.ProcessingModule<File, CARROT_Result>;


/** Global sam onnx session because only one model */
let sam_onnx_session:onnx_sam.ONNX_SamSession|undefined = undefined;




/** Factory function to pass additional props to CARROT_Content, 
 *  as it's instantiated in a different part which is not aware of them. */
function create_CARROT_Content(
    $available_models: Readonly< Signal<CARROT_AvailableModels|undefined> >,
) {


class CARROT_Content extends base.SingleFileContent<CARROT_Result>{
    canvas_ref: preact.RefObject<EditCanvas> = preact.createRef()
    edit_menu_ref: preact.RefObject<EditMenu> = preact.createRef()
    sam_modal_ref: preact.RefObject<SAM_Modal> = preact.createRef()
    svg_overlay_ref: preact.RefObject<TreeringsSVGOverlay> = preact.createRef()
    
    $active_editing_mode: Signal<CARROT_EditingMode> = new Signal(null)
    $editing_brush_size:  Signal<number> = new Signal(10)
    
    /** Whether to draw, erase or use SAM */
    $drawing_mode: Signal<DrawingMode> = new Signal('brush')

    /** Whether to show overlays */
    $overlays_visible:Readonly<Signal<boolean>> = signals.computed(() => {
        return this.$result_visible.value 
        && this.$active_editing_mode.value != 'cells'
        && this.$active_editing_mode.value != 'treerings'
        && this.$result_opacity.value > 0
    })

    /** Checkbox value, whether to show cells grouped by ring or individually */
    $show_grouped_cells:Signal<boolean> = new Signal(true);
    
    #_ = signals.effect( () => {
        if(this.$active_editing_mode.value != null) {
            document.addEventListener('keydown', this.handle_ctrl_z);
        } else {
            document.removeEventListener('keydown', this.handle_ctrl_z);
        }
    } )

    $aoi_disabled:Readonly<Signal<boolean>>  = signals.computed(
        () => !('treeringmap' in this.props.$result.value.data)
    )


    override result_overlays(): JSX.Element {
        const $overlay_css: Readonly<Signal<JSX.CSSProperties>> = signals.computed(
            () => ({ opacity: this.$result_opacity.value / 100 })
        )
        return <>
        <SignalCSSDiv $css={$overlay_css}>
            <SignalAwareImageOverlay 
                $image   = { this.$overlayimage }
                $visible = { this.$overlays_visible }
            />
            <TreeringsSVGOverlay 
                ref  = { this.svg_overlay_ref }
                size = { this.$og_imagesize.value ?? {height:0, width:0} }
                $result = { this.props.$result }
                $scale  = { this.$scale }
                $visible = { this.$overlays_visible }
                $aoi_edit_active = { signals.computed(
                    () => this.$active_editing_mode.value == 'aoi'
                )}
            />
            <EditCanvas 
                ref = {this.canvas_ref} 
                $active_modality = { this.$active_editing_mode }
                $drawing_mode = { this.$drawing_mode }
                $imagesize   = { this.$imagesize }
                $brush_size  = { this.$editing_brush_size }
                $inputblob   = { signals.computed(() => 
                    _get_map_for_editmode(
                        this.$active_editing_mode.value,
                        this.props.$result.value,
                    )
                ) }
                on_new_sam_box = { this.on_sam_new_box }
            />

            {/* <SAM_Modal ref={this.sam_modal_ref} /> */}
        </SignalCSSDiv>
        </>
    }

    $overlayimage: Readonly<Signal<File|null>> = signals.computed( () => {
        //subscription
        const resultdata_:CARROT_Data = this.props.$result.value.data;
        if(is_unfinished(resultdata_))
            return null;
        
        // NOTE: re-declaring because typescript complains
        const resultdata:CARROT_Data = this.props.$result.value.data;
        if('colored_cellmap' in resultdata && this.$show_grouped_cells.value)
            return resultdata.colored_cellmap;
        else if('instancemap' in resultdata)
            return resultdata.instancemap
        else if('cellmap' in resultdata)
            return resultdata.cellmap
        else if('treeringmap' in resultdata)
            return resultdata.treeringmap
        else
            return null;
    } )


    // NOTE: adding <SAM_Modal /> in result_overlays() caused issues
    // TODO: does not belong here, should exist only once
    override render():JSX.Element {
        return <>
            { super.render(this.props) }
            <SAM_Modal ref={this.sam_modal_ref} />
        </>
    }

    /** CSS filter: brightness() of the input image 
     *  - set to 70% when a result gets loaded
     *  - set to 70% when editing becomes active 
     *  - set to 100% after editing if there is no result
     *  - controlled by slider otherwise */
    $image_brightness: Signal<number> = new Signal(100)

    #_brightness_effect = signals.effect(() => {
        const edit_on: boolean = this.$active_editing_mode.value != null
        const result_ok: boolean = this.props.$result.value.status === 'processed'
    
        this.$image_brightness.value = edit_on || result_ok ? 70 : 100
    })


    /** CSS opacity of the result overlay and canvas 
     *  - set to 100% when a result gets loaded or editing mode changes
     *  - controlled by slider otherwise */
    $result_opacity:   Signal<number> = new Signal(100)

    #_opacity_effect = signals.effect(() => {
        // subscriptions
        const _edit_on: boolean = this.$active_editing_mode.value != null
        const _result_ok: boolean = this.props.$result.value.status === 'processed'
    
        // just reset to 100
        this.$result_opacity.value = 100
    })


    override view_menu_items(): JSX.Element[] {
        const $group_cells_active: Readonly<Signal<boolean>> = signals.computed(
            () => 'colored_cellmap' in this.props.$result.value.data
        )
        const $opacity_active: Readonly<Signal<boolean>> = signals.computed(
            () => this.$overlayimage.value != null 
            || this.$active_editing_mode.value != null
        )
        return [
            <MenuSlider 
                label    = 'Image Brightness'
                icon     = 'sun'
                minimum  = { 0 }
                maximum  = { 100 }
                $value   = { this.$image_brightness }
                key      = { 1 }
            />, 
            <MenuSlider 
                label    = 'Result Opacity'
                icon     = 'adjust'
                minimum  = { 0 }
                maximum  = { 100 }
                $value   = { this.$result_opacity }
                $active  = { $opacity_active }
                key      = { 1 }
            />, 
            <base.Checkbox 
                label   = "Group cells by tree ring"
                $active = { $group_cells_active }
                $value  = { this.$show_grouped_cells }
                key     = { 0 }
            />, 
        ]
    }

    override content_menu_extras(): JSX.Element[] {
        return [
            <EditMenu 
                ref = {this.edit_menu_ref}
                on_apply = { this.on_apply_editing_changes }
                on_clear = { () => this.canvas_ref.current?.clear() }
                on_sam3_propagate = { this.on_sam3_full }
                on_undo  = { () => this.canvas_ref.current?.undo() }
                on_set_aoi_to_full_image    = {this.on_set_aoi_to_full_image}
                on_reverse_growth_direction = {this.on_reverse_growth_direction}
                $active_modality   = { this.$active_editing_mode }
                $drawing_mode      = { this.$drawing_mode }
                $brush_size        = { this.$editing_brush_size }
                $aoi_disabled      = { this.$aoi_disabled }
                $can_show_sam3_propgate = { 
                    signals.computed( () => this.#$last_sam3_box.value != null ) 
                }
                key = { 0 } // to make typescript happy
            />
        ]
    }

    // TODO: needs error messages to user
    on_apply_editing_changes: () => Promise<boolean> = async () => {
        const backend:GenericBackend|CARROT_Backend|null = 
            this.props.$processingmodule.value
        const mode:CARROT_EditingMode = this.$active_editing_mode.value
        if(!(backend instanceof CARROT_Backend)
        || mode == null)
            return false;

        
        const current_data:CARROT_Data = this.props.$result.value.data;
        let new_data:CARROT_Data = {...current_data}
        
        if(mode == 'aoi') {
            const aoi_points:AoIRect|null = this.svg_overlay_ref.current!.get_aoi();

            // for type safety
            type AOITYPE_IN_DATA = Extract<CARROT_Data, { aoi: unknown }>['aoi']
            const aoi:AOITYPE_IN_DATA = aoi_points;
            new_data = {...new_data, aoi}
        }


        // TODO: editing destroy cellmap_og / treeringmap_og !        ?? or maybe not
        if(mode == 'cells' || mode == 'treerings'){
            const blob:Blob|null = await this.canvas_ref.current!.to_blob()
            if(blob == null)
                return false;
            
            const filename = `${this.props.input.name}.${mode}.png`
            const edited_file = new File([blob], filename)
            const attribute:string= {
                'cells'    : 'cellmap',
                'treerings': 'treeringmap',
            }[mode];
            new_data = {...new_data, [attribute]:edited_file}
        }

        const unfinished_result: UnfinishedCARROT_Result = {
            status:    'processing',
            inputname: this.props.input.name,
            data: new_data
        }
        // awkward
        this.props.$result.value = new CARROT_Result('processing');
        const edited_result:CARROT_Result = 
            await backend.postprocess_result(unfinished_result, this.props.input)

        // TODO: if not succesful then maybe shouldnt set $result.value ?
        this.props.$result.value = edited_result;
        return (edited_result.status == 'processed');
    }

    on_reverse_growth_direction = () => {
        this.props.$result.value = 
            CARROT_Result.reverse_growth_direction(this.props.$result.value)
    }

    on_set_aoi_to_full_image = () => {
        this.svg_overlay_ref.current!.set_aoi_to_full_image()
    }

    override input_image_css(): 
    Readonly<signals.Signal<JSX.CSSProperties>> | undefined {
        //return this.$dim_input_image_when_editing
        return signals.computed( 
            () => ({filter: `brightness(${this.$image_brightness.value / 100})`}) 
        )
    }

    handle_ctrl_z = (e:KeyboardEvent) => {
        if(e.ctrlKey && e.key === 'z') {
            e.preventDefault();
            this.canvas_ref.current!.undo()
        }
    }




    #_prev_drawing_mode:DrawingMode = this.$drawing_mode.value;
    #_1 = this.$drawing_mode.subscribe( (mode:DrawingMode) => {
        // TODO: clear cursor when activating sam
        if(mode == 'sam')
            this.on_sam_activate(this.#_prev_drawing_mode)
        else if(mode == 'sam3')
            this.on_sam3_activate(this.#_prev_drawing_mode)
        
        this.#_prev_drawing_mode = mode;
    } )
    

    #sam_downloaded: boolean  = is_sam_downloaded($available_models.value).sam
    #sam3_downloaded: boolean = is_sam_downloaded($available_models.value).sam3


    /** Download SAM (v1) if needed, send image to flask for encoding, 
     *  create a new ONNX session for the decoder. */
    on_sam_activate = async (prev_mode:DrawingMode) => {
        const backend:GenericBackend|CARROT_Backend|null = 
            this.props.$processingmodule.value
        if(!(backend instanceof CARROT_Backend)){
            console.error('Processing backend is not a CARROT backend', backend)
            this.$drawing_mode.value = prev_mode;
            return;
        }
        
        if(sam_onnx_session != undefined)
            return;
        
        // TODO: check if image not too large, incl px/um

        if(!this.#sam_downloaded){
            const proceed:boolean = 
                await this.sam_modal_ref.current!.show_download_required('sam')
            if(!proceed) {
                // user cancelled or something went wrong, back to previous mode
                this.$drawing_mode.value = prev_mode;
                return;
            }

            const ok:boolean = await this._download_sam('sam')
            if(!ok){
                await this.sam_modal_ref.current!.show_error(
                    "Failed to download Segment Anything"
                )
                // back to previous mode
                this.$drawing_mode.value = prev_mode;
                return;
            }
            this.#sam_downloaded = ok;
        }

        
        const session:Error|onnx_sam.ONNX_SamSession = 
            await onnx_sam.create_onnx_sam_session_hardcoded_from_local_origin()
        if(session instanceof Error){
            // TODO: unlock modal / show error
            console.error('ONNX session error: ', session)
            await this.sam_modal_ref.current!.show_error(
                "Failed to initialize Segment Anything"
            )
            // back to previous mode
            this.$drawing_mode.value = prev_mode;
            return
        }

        await this.sam_modal_ref.current?.show_instructions('sam')

        // global
        sam_onnx_session = session;

        await this.sam_modal_ref.current!.close()
    }



    #sam3_instructions_already_shown:boolean = false

    /** Download SAM3 if needed. */
    on_sam3_activate = async (prev_mode:DrawingMode) => {
        const backend:GenericBackend|CARROT_Backend|null = 
            this.props.$processingmodule.value
        if(!(backend instanceof CARROT_Backend)){
            console.error('Processing backend is not a CARROT backend', backend)
            this.$drawing_mode.value = prev_mode;
            return;
        }
        // clear last box if still there
        this.#$last_sam3_box.value = null;

        if(!this.#sam3_downloaded) {
            const proceed:boolean = 
                await this.sam_modal_ref.current!.show_download_required('sam3')
            if(!proceed) {
                // user cancelled or something went wrong, back to previous mode
                this.$drawing_mode.value = prev_mode;
                return;
            }

            const ok:boolean = await this._download_sam('sam3')
            if(!ok){
                await this.sam_modal_ref.current!.show_error(
                    "Failed to download Segment Anything 3"
                )
                // back to previous mode
                this.$drawing_mode.value = prev_mode;
                return;
            }
            this.#sam3_downloaded = ok;
        }

        if(!this.#sam3_instructions_already_shown){
            await this.sam_modal_ref.current?.show_instructions('sam3')
            this.#sam3_instructions_already_shown = true
        }

        await this.sam_modal_ref.current!.close()
    }


    async _download_sam(samversion:'sam'|'sam3'): Promise<boolean> {
        await this.sam_modal_ref.current!.show_downloading()

        const {encoder:encoderurl, decoder:decoderurl} = 
            onnx_sam.HARDCODED_SAM_URLS[samversion];

        const encoderfilename:string = base.util.file_basename(encoderurl);
        const decoderfilename:string = base.util.file_basename(decoderurl)

        const decoder_savepath = `models/sam/${decoderfilename}`
        const encoder_savepath = `models/sam/${encoderfilename}`

        const origin:string = self.location.origin
        const encoderfile:File|Error = await base.util.fetch_with_progress(
            new URL(`proxy?url=${encoderurl}&savepath=${encoder_savepath}`, origin),
            async (progress:{total:number|null, received:number}) => {
                const percent:number = 100 * progress.received / progress.total!;
                await this.sam_modal_ref.current!.show_downloading(percent)
            }
        )

        await this.sam_modal_ref.current!.show_downloading(0)
        const decoderfile:File|Error = await base.util.fetch_with_progress(
            new URL(`proxy?url=${decoderurl}&savepath=${decoder_savepath}`, origin),
            async (progress:{total:number|null, received:number}) => {
                const percent:number = 100 * progress.received / progress.total!;
                await this.sam_modal_ref.current!.show_downloading(percent)
            }
        )
        if(encoderfile instanceof Error || decoderfile instanceof Error)
            return false;

        // modal not closed here, closed by caller
        return true
    }

    on_sam_new_box = (box:Box) => {
        if(this.$drawing_mode.value == 'sam')
            this.on_sam1_new_box(box)
        else if(this.$drawing_mode.value == 'sam3')
            this.on_sam3_new_box(box)
        else
            console.error(`Unexpected drawing mode ${this.$drawing_mode.value}`)
    }

    on_sam1_new_box = async (box:Box) => {
        if(!sam_onnx_session){
            console.error('Cannot run SAM decoder. Not preprocessed')
            return;
        }

        const backend:GenericBackend|CARROT_Backend|null = 
            this.props.$processingmodule.value
        if(!(backend instanceof CARROT_Backend)){
            console.error('Processing backend is not a CARROT backend', backend)
            return;
        }
    
        const box_at_og_size:Box =
            onnx_sam.scale_box(box, this.$imagesize.value!, this.$og_imagesize.value!)

        const result0:CARROT_Result = this.props.$result.value;
        const output: onnx_sam.SamOutputOnCrop|Error = 
            await onnx_sam.sam_process_box_on_crop(
                this.props.input, 
                box_at_og_size, 
                sam_onnx_session, 
                async (...args) => {
                    // TODO: awkward
                    this.props.$result.value = new CARROT_Result('processing');

                    const output: Float32Array|Error = 
                        await backend.sam_encode_crop(...args)
                    
                    return output
                },
                this.$imagesize.value!
            )
        this.props.$result.value = result0
        if(output instanceof Error){
            console.error('SAM decoder returned error:', output)
            return;
        }

        console.log('SAM:', box, box_at_og_size, output.mask.shape)
        this.canvas_ref.current!.sam_paste_result(
            output.mask.data, 
            onnx_sam.box_size(output.cropbox), 
            output.cropbox
        )
    }

    /** User has drawn a box in SAM3 mode, apply on a patch around the box first. */
    on_sam3_new_box = (box:Box) => {
        this.process_sam3(box, /*full=*/false)
    }

    #$last_sam3_box:Signal<Box|null> = new Signal(null);

    /** User seems happy with the sam3 box and wants to apply it the full image */
    on_sam3_full = () => {
        if(this.#$last_sam3_box.value != null)
            this.process_sam3(this.#$last_sam3_box.value, /*full=*/true)
    }


    async process_sam3(box:Box, full:boolean) {
        const backend:GenericBackend|CARROT_Backend|null = 
            this.props.$processingmodule.value
        if(!(backend instanceof CARROT_Backend)){
            console.error('Processing backend is not a CARROT backend', backend)
            return;
        }

        // TODO: awkward
        const result0:CARROT_Result = this.props.$result.value;
        this.props.$result.value = new CARROT_Result('processing');
        const on_progress = (progress:number) => {
            const r = new CARROT_Result('processing')
            // TODO: this should be part of the constructor
            r.progress = progress;
            r.message  = 'Processing full image ...' 
            this.props.$result.value = r;
        }
        const output:Sam3Output|Error = 
            await backend.sam3_encode_decode(this.props.input, box, full, on_progress)
        this.props.$result.value = result0;
        if(output instanceof Error)
            return output;
        
        this.canvas_ref.current!.sam_paste_result(output.maskdata, output.masksize)
        // set box if applied locally, clear if applied globally
        this.#$last_sam3_box.value = full? null : box;
    }
}

return CARROT_Content;
} // end create_CARROT_Content


function is_sam_downloaded(
    available_models: Record<string, base.settings.ModelInfo[]>|undefined
): {sam:boolean, sam3:boolean} {
    let sam_downloaded:boolean = false;
    if(available_models && 'sam' in available_models){
        const modelnames:string[] = available_models['sam'].map( 
            (info:base.settings.ModelInfo) => info.name 
        )
        const encoder_ok:boolean = 
            modelnames.includes('sam_encoder_vit_b')
        const decoder_ok:boolean = 
            modelnames.includes('sam_decoder_vit_b')
        sam_downloaded = (encoder_ok && decoder_ok)
    }

    let sam3_downloaded:boolean = false;
    if(available_models && 'sam' in available_models){
        const modelnames:string[] = available_models['sam'].map( 
            (info:base.settings.ModelInfo) => info.name 
        )
        const encoder_ok:boolean = 
            modelnames.includes('sam3_image_encoder_full')
        const decoder_ok:boolean = 
            modelnames.includes('sam3_decoder_with_box_feats')
            sam3_downloaded = (encoder_ok && decoder_ok)
    }

    return {sam:sam_downloaded, sam3:sam3_downloaded}
}





function _get_map_for_editmode(
    mode:   CARROT_EditingMode, 
    result: CARROT_Result,
): File|null {
    if(mode == 'cells' && 'cellmap' in result.data)
        return result.data.cellmap;
    if(mode == 'treerings' && 'treeringmap' in result.data)
        return result.data.treeringmap;
    return null;
}


/** Simple wrapper around ImageOverlay that accepts a signal instead of directly
 *  a value, to avoid re-rendering of the top component. */
class SignalAwareImageOverlay extends preact.Component<{
    $image:   Readonly<Signal<File|null>>
    $visible: Readonly<Signal<boolean>>,
    $css?:    Readonly<Signal<JSX.CSSProperties>>
}> {
    override render(): JSX.Element {
        return <base.imageoverlay.ImageOverlay
            image    = {this.props.$image.value}
            $visible = {this.props.$visible}
            $css     = {this.props.$css}
        />
    }
}


/** A `<div>` which acceps a signal with CSS properties */
class SignalCSSDiv extends preact.Component<{
    children: preact.ComponentChildren
    $css?:    Readonly<Signal<JSX.CSSProperties>>
}> {
    ref:preact.RefObject<HTMLDivElement> = preact.createRef()

    render(): JSX.Element {
        return <div ref={this.ref}>
            { this.props.children }
        </div>
    }

    #css_effect = signals.effect(() => {
        this.apply_css_to_canvas(this.props.$css?.value ?? {})
    })


    // NOTE: passing style = { $css } doesnt seem to work, 
    // therefore applying it manually here
    apply_css_to_canvas(css: JSX.CSSProperties): void {
        const div: HTMLDivElement|null = this.ref.current
        if(div == null)
            return

        Object.assign(div.style, css)
    }

    override componentDidMount(): void {
        this.apply_css_to_canvas(this.props.$css?.value ?? {})
    }

    /** Paste input onto canvas after every render, i.e a new <canvas> */
    override componentDidUpdate(): void {
        this.apply_css_to_canvas(this.props.$css?.value ?? {})
    }

    override componentWillUnmount(): void {
        // cleanup
        this.#css_effect()
    }
}




type EditMenuProps = {
    /** @input-output The currently active drawing modality (cells/rings/aoi) 
     *  or `null` if not active. */
    $active_modality: Signal<CARROT_EditingMode>;

    /** @output Whether to draw, erase or use SAM */
    $drawing_mode: Signal<DrawingMode>;

    /** @output The brush size as selected by the user in the slider */
    $brush_size: Signal<number>;

    /** Callback issued when user wants to apply editing changes. 
     *  Should return false if something went wrong. */
    on_apply: () => boolean|Promise<boolean>;

    /** Callback issued when user wants to cancel the editing process */
    on_clear: () => void;

    /** Callback issued when user wants to undo the last step */
    on_undo: () => void;

    /** Callback issued when user wants to apply SAM3 on the full image */
    on_sam3_propagate: () => void;

    /** Callback, user wants to reverse the direction of tree rings */
    on_reverse_growth_direction: () => void;

    /** Callback issued when user requests to set the AoI the the full image */
    on_set_aoi_to_full_image: () => void;


    /** @input If true, "Edit Area of Interest" will be disabled */
    $aoi_disabled: Readonly<Signal<boolean>>;

    /** @input If true will show "Propagate" button in sam3 mode */
    $can_show_sam3_propgate: Readonly<Signal<boolean>>;
}

class EditMenu extends preact.Component<EditMenuProps> {
    ref:preact.RefObject<HTMLDivElement> = preact.createRef()

    brush_size_slider:preact.RefObject<HTMLDivElement> = preact.createRef()

    $menu_active:Readonly<Signal<'active'|null>> = signals.computed(
        () => this.props.$active_modality.value ? 'active': null
    )

    $editing_active: Readonly<Signal<boolean>> = signals.computed(
        () => ['cells', 'treerings', 'aoi'].includes(
            // @ts-ignore stupid typescript
            this.props.$active_modality.value
        )
    )

    // TODO: do not show button sam3 output already covers the full image
    // TODO: or when not performed on a single local patch yet
    $sam3_propagate_visible: Readonly<Signal<boolean>> = signals.computed(
        () => this.$editing_active.value 
           && this.props.$drawing_mode.value == 'sam3'
           && this.props.$can_show_sam3_propgate.value
    )


    render(props:EditMenuProps): JSX.Element {
        // const sam_button_tooltip:string|undefined = 
        //     props.$too_large_for_sam.value? "Image too large" : undefined;
        
        return (
        <div class={
            `ui simple dropdown icon item edit-menu-button ${this.$menu_active}`} 
            ref = {this.ref}
        >
            <i class="pen icon"></i>
            {/* NOTE: lower z-index so that the 'View' menu with 
                the brightness slider can be above this one */}
            <div class="menu edit-menu" style={{zIndex:5}}>
                <MenuButton 
                    label = 'Edit cells'
                    icon  = 'pen'
                    $visible = { signals.computed(
                        () => ['cells', null].includes(this.props.$active_modality.value)
                    ) }
                    $highlighted = { signals.computed( 
                        () => this.props.$active_modality.value == 'cells' ) 
                    }
                    on_click = { () => this.activate_mode('cells') }
                />
                <MenuButton 
                    label = 'Edit tree rings'
                    icon  = 'pen'
                    $visible = { signals.computed(
                        () => ['treerings', null].includes(
                            this.props.$active_modality.value
                        )
                    ) }
                    $highlighted = { signals.computed( 
                        () => this.props.$active_modality.value == 'treerings' ) 
                    }
                    on_click = { () => this.activate_mode('treerings') }
                />
                <MenuButton 
                    label = 'Edit area of interest'
                    // icon  = 'vector square'
                    icon  = 'expand'
                    $visible = { signals.computed(
                        () => ['aoi', null].includes(
                            this.props.$active_modality.value
                        )
                    ) }
                    $highlighted = { signals.computed( 
                        () => this.props.$active_modality.value == 'aoi' ) 
                    }
                    $disabled = { this.props.$aoi_disabled }
                    on_click = { () => this.activate_mode('aoi') }
                />
                <MenuButton 
                    label = 'Reverse growth direction'
                    icon  = 'exchange alternate'
                    $visible = { signals.computed(
                        () => this.props.$active_modality.value == null
                    ) }
                    // TODO: should be disabled when no result
                    on_click = {this.props.on_reverse_growth_direction}
                />
        
                {/* visible only if edit mode is active */}
                <EditSubMenu_CellsTreerings 
                    $active_modality   = {props.$active_modality}
                    $drawing_mode      = {props.$drawing_mode}
                    $brush_size        = {props.$brush_size}
                    on_undo            = {props.on_undo}
                />
                <EditSubMenu_AoI 
                    $active_modality     = {props.$active_modality} 
                    on_set_to_full_image = { props.on_set_aoi_to_full_image }
                />

            
                <MenuDivider $visible={this.$editing_active} />
                <MenuButton 
                    label = 'Reset'
                    icon  = 'times red'
                    $visible = { this.$editing_active }
                    on_click = {this.on_clear}
                />
                <MenuButton 
                    label = 'Propagate'
                    icon  = 'forward blue'
                    $visible = { this.$sam3_propagate_visible }
                    on_click = {this.on_sam3_propagate}
                />
                <MenuButton 
                    label = 'Apply'
                    icon  = 'check green'
                    $visible = { this.$editing_active }
                    on_click = {this.on_apply}
                />
            </div>
        </div>
        )
    }


    activate_mode(mode:Exclude<CARROT_EditingMode, null>) {
        this.on_clear()
        this.props.$active_modality.value = mode;
    }

    /** Cancel the editing process. */
    on_clear = () => {
        this.props.on_clear()
        this.props.$active_modality.value = null;
        this.props.$drawing_mode.value = 'brush';
    }

    /** Apply editing changes. */
    on_apply = async () => {
        const status:boolean = await this.props.on_apply()
        // only clear if successful
        if(status)
            this.on_clear()
    }

    /** Process the full image with SAM3 */
    on_sam3_propagate = async () => {
        this.props.on_sam3_propagate()   
    }
}



type EditSubMenu_CellsTreeringsProps = {
    /** @input The currently active drawing modality (cells/rings/aoi) 
     *  or `null` if not active. */
    $active_modality: Readonly<Signal<CARROT_EditingMode>>;

    /** @output Whether to draw, erase or use SAM */
    $drawing_mode: Signal<DrawingMode>;

    /** @output The brush size as selected by the user in the slider */
    $brush_size: Signal<number>;

    /** Called when user clicks on the undo button */
    on_undo: () => unknown;

}

/** A part of the editing menu that is only shown when editing cells or treerings */
class EditSubMenu_CellsTreerings extends preact.Component<EditSubMenu_CellsTreeringsProps>{

    /** @input Whether to show this submenu */
    $active: Readonly<Signal<boolean>> = signals.computed( () => {
        return this.props.$active_modality.value == 'cells'
            || this.props.$active_modality.value == 'treerings';
    } )

    brush_size_slider:preact.RefObject<HTMLDivElement> = preact.createRef()

    render(): JSX.Element {
        return <>
            <MenuDivider $visible={this.$active} />
            <MenuDivider $visible={this.$active} />
            <MenuButton 
                label = 'Paint'
                icon  = 'paint brush'
                $visible = { this.$active }
                $highlighted = { signals.computed(
                    () => this.props.$drawing_mode.value == 'brush'
                ) }
                on_click = {() => this.props.$drawing_mode.value = 'brush'}
            />
            <MenuButton 
                label = 'Erase'
                icon  = 'eraser'
                $visible = { this.$active }
                $highlighted = { signals.computed(
                    () => this.props.$drawing_mode.value == 'erase'
                ) }
                on_click = {() => this.props.$drawing_mode.value = 'erase'}
            />
            <MenuButton 
                label = 'Segment Anything'
                icon  = 'magic'
                $visible = { signals.computed(
                    () => this.props.$active_modality.value == 'cells'
                ) }
                $highlighted = { signals.computed(
                    () => this.props.$drawing_mode.value == 'sam'
                ) }
                on_click = {() => this.props.$drawing_mode.value = 'sam'}
            />
            <MenuButton 
                label = 'Segment Anything 3'
                icon  = 'magic'
                $visible = { signals.computed(
                    () => this.props.$active_modality.value == 'cells'
                ) }
                $highlighted = { signals.computed(
                    () => this.props.$drawing_mode.value == 'sam3'
                ) }
                on_click = {() => this.props.$drawing_mode.value = 'sam3'}
                //tooltip  = { sam_button_tooltip }
                //$disabled = { this.props.$too_large_for_sam }0
            />

            <MenuDivider $visible={this.$active} />
            {/* <MenuButton 
                label = 'Brush size'
                icon  = 'brush'
                $visible = { signals.computed(
                    () => this.$active.value 
                        && ( 
                            this.props.$drawing_mode.value == 'brush'
                            || this.props.$drawing_mode.value == 'erase'
                        )
                ) }
            > 
                <div 
                    class = "ui slider brush-size-slider" 
                    style = "padding:0px; padding-top:5px;"
                    ref   = {this.brush_size_slider}
                ></div>
            </MenuButton> */}
            <MenuSlider 
                label    = 'Brush Size'
                icon     = 'brush'
                minimum  = { 0 }
                maximum  = { 100 }
                $value   = { this.props.$brush_size }
                $visible = { signals.computed(
                    () => this.$active.value 
                        && ( 
                            this.props.$drawing_mode.value == 'brush'
                            || this.props.$drawing_mode.value == 'erase'
                        )
                ) }
            />

            <MenuDivider $visible={this.$active} />
            <MenuButton 
                label = 'Undo'
                icon  = 'undo'
                $visible = { this.$active }
                on_click = {this.props.on_undo}
            />
        </>
    }

    // override componentDidMount(): void {
    //     const starting_brush_size = 10
    //     this.props.$brush_size.value = starting_brush_size
    //     $(this.brush_size_slider.current)
    //         .slider({
    //             min:   0,
    //             max:   60,
    //             start: starting_brush_size,
    //             onChange: (x:number) => this.props.$brush_size.value = x
    //         })
    // }
}


type EditSubMenu_AoI_Props = {
    /** @input The currently active drawing modality (cells/rings/aoi) 
     *  or `null` if not active. */
    $active_modality: Readonly<Signal<CARROT_EditingMode>>;

    /** Callback issued when user requests to set the AoI the the full image */
    on_set_to_full_image: () => void;
}

/** A part of the editing menu that is only shown when editing cells or treerings */
class EditSubMenu_AoI extends preact.Component<EditSubMenu_AoI_Props> {

    /** @input Whether to show this submenu */
    $active: Readonly<Signal<boolean>> = signals.computed( () => {
        return this.props.$active_modality.value == 'aoi';
    } )


    render(): JSX.Element {
        return <>
            <MenuDivider $visible={this.$active} />
            <MenuButton 
                label = 'Set to full image'
                icon  = 'vector square'
                $visible = { this.$active }
                on_click = {this.props.on_set_to_full_image}
            />
        </>
    }
}






type EditCanvasProps = {
    /** @input The currently active drawing modality (cells/rings) 
     *  or `null` if not active. */
    $active_modality: Readonly< Signal<CARROT_EditingMode> >;
    
    /** @input Whether to draw, erase or use SAM */
    $drawing_mode: Readonly< Signal<DrawingMode> >;

    /** @input Drawing brush size */
    $brush_size:  Readonly< Signal<number> >

    /** @input The size of the underlying input image */
    $imagesize: Readonly< Signal<base.util.Size|null> > 

    /** Image blob to paste onto canvas when in drawing mode */
    $inputblob?: Readonly< Signal<Blob|null> >

    /** Callback issued when user specifies a box to segment with sam  */
    on_new_sam_box?: (box:Box) => void;
}

class EditCanvas extends preact.Component<EditCanvasProps> {
    ref: preact.RefObject<HTMLCanvasElement> = preact.createRef()

    /** @input Whether the canvas should be drawing */
    $active: Readonly<Signal<boolean>> = signals.computed( 
        () => (this.props.$active_modality.value == 'cells'
            || this.props.$active_modality.value == 'treerings'
        )
    )

    /** The full image is stored after each modification in here. */
    undo_history: Blob[] = [];

    /** Clear the undo_history on every mode change */
    #_ = this.$active.subscribe( () => {
        this.undo_history = [];
    } )

    render(props:EditCanvasProps): JSX.Element {
        let canvas: JSX.Element|null = null

        // TODO: need to paste previous result onto canvas
        if(this.$active.value){
            canvas = <canvas 
                ref         = { this.ref }
                width       = { props.$imagesize.value?.width }
                height      = { props.$imagesize.value?.height }
                class       = "editing-canvas overlay" 
                onMouseDown = { this.on_mousedown }
                onMouseMove = { this.on_mousemove }
                style       = {{
                    ...base.styles.overlay_css,
                    cursor:         'crosshair',
                    imageRendering: 'pixelated',
                    pointerEvents:  'all',
                }}
            > </canvas>
        }

        return <>
            { canvas }
        </>
    }


    /** Paste input onto canvas after every render, i.e a new <canvas> */
    override componentDidUpdate(): void {
        if(this.ref.current == null
        || !this.props.$inputblob?.value)
            return;
        
        paste_blob_onto_canvas(this.ref.current, this.props.$inputblob.value)
    }


    async clear() {
        const canvas:HTMLCanvasElement|null = this.ref.current;
        if(canvas == null)
            return;
        
        const ctx:CanvasRenderingContext2D|null = canvas.getContext('2d')
        if(ctx == null)
            return false;
        
        await this._restore_cursor_patch(ctx)
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    async undo() {
        if(this.ref.current == null
        || this.undo_history.length == 0)
            return;
        
        const blob:Blob = this.undo_history.pop()!
        await this.clear()
        await paste_blob_onto_canvas(this.ref.current, blob)
    }

    to_blob(): Promise<Blob|null> {
        this._restore_cursor_patch(null)
        const promise = new Promise( (resolve:(x:Blob|null) => void) => {
            this.ref.current?.toBlob( resolve )
        } )
        return promise;
    }

    /** Internal flag. Set when user is actively drawing. */
    _drawing:boolean = false;

    on_mousedown = async (mousedown_event:MouseEvent): Promise<boolean> => {
        if(this.ref.current == null
        || !this.$active.value)
            return false;
        
        // ignore if shift key is pressed; user wants to move the image
        if(mousedown_event.shiftKey)
            return false;

        const ctx:CanvasRenderingContext2D|null = this.ref.current.getContext('2d')
        if(ctx == null)
            return false;
        
        if(['sam', 'sam3'].includes(this.props.$drawing_mode.value))
            return await this._sam_mousedown(mousedown_event, ctx)
        else
            return await this._brush_mousedown(mousedown_event, ctx)
    }

   
    /** Draw a cursor to indicate the brush size */
    on_mousemove = (mouse_event:MouseEvent):boolean => {
        if(this.ref.current == null)
            return false;
        
        // ignore if shift key is pressed; user wants to move the image
        if(mouse_event.shiftKey)
            return false;

        // dont draw cursor if painting/erasing
        if(this._drawing)
            return false;

        // draw only in brush and erase modes
        if(!(this.props.$drawing_mode.value == 'brush'
           || this.props.$drawing_mode.value == 'erase'))
            return false;
        
        const erase:boolean    = this.props.$drawing_mode.value == 'erase';
        const brushsize:number = Math.max(1, this.props.$brush_size.value)
        let   diameter:number  = erase? brushsize*2 : brushsize;
        const largest_cursor:number = 
            Math.max(...Object.keys(CURSORS_B64).map(Number))
        diameter = Math.min(diameter, largest_cursor)
        
        const cursor_b64:string|undefined = CURSORS_B64[diameter]
        if(!cursor_b64)
            return false
        const cursormask:Uint8Array = base64_to_uint8(cursor_b64)
        // actual diameter depends on mask
        diameter = Math.sqrt(cursormask.length)

        const ctx:CanvasRenderingContext2D|null = this.ref.current.getContext('2d')
        if(ctx == null)
            return false;
        this._restore_cursor_patch(ctx)

        const p: Point = base.ui_util.page2element_coordinates(
            {x:mouse_event.pageX, y:mouse_event.pageY},
            this.ref.current, 
            this.props.$imagesize.value!,
        )
        this._save_cursor_patch_at_point(ctx, p, diameter*2+1)

        const p0 = {
            x: Number( (p.x - diameter/2).toFixed(0) ), 
            y: Number( (p.y - diameter/2).toFixed(0) ),
        }
        const box:Box = {
            x0: p0.x,
            y0: p0.y,
            x1: p0.x + diameter,
            y1: p0.y + diameter,
        }
        this._paste_cursor(ctx, cursormask, box, [255,0,0,255])

        // dont stop propagating event
        return false;
    }


    async _brush_mousedown(
        mousedown_event: MouseEvent, 
        ctx: CanvasRenderingContext2D,
    ): Promise<boolean> {
        const erase:boolean = this.props.$drawing_mode.value == 'erase';
        const brushsize:number = Math.max(1, this.props.$brush_size.value)
        let   diameter:number = erase? brushsize*2 : brushsize;
        const largest_cursor:number = 
            Math.max(...Object.keys(CURSORS_B64).map(Number))
        diameter = Math.min(diameter, largest_cursor)

        const cursor_b64:string|undefined = CURSORS_B64[diameter]
        if(!cursor_b64)
            return false;
        const cursormask:Uint8Array = base64_to_uint8(cursor_b64)
        // actual diameter depends on mask
        diameter = Math.sqrt(cursormask.length)

        const color:[number,number,number,number] = 
            erase? [0,0,0,0] : [255,255,255,255];
        
        this._drawing = true;

        this._restore_cursor_patch(ctx)
        await this._push_undo()

        let _prev:Point|null = null
        base.ui_util.start_drag(
            mousedown_event, 
            this.ref.current!, 
            this.props.$imagesize.value!,
            // on_move
            (start:Point, end:Point) => { 
                if(_prev == null)
                    _prev = start;
                
                const steps:Point[] = interpolate_points(_prev, end, diameter/3)
                for(const p of steps){
                    const p0 = {
                        x: Number( (p.x - diameter/2).toFixed(0) ), 
                        y: Number( (p.y - diameter/2).toFixed(0) ),
                    }
                    const box:Box = {
                        x0: p0.x,
                        y0: p0.y,
                        x1: p0.x + diameter,
                        y1: p0.y + diameter,
                    }
                    this._paste_cursor(ctx, cursormask, box, color)
                }
                
                _prev = end;
            },
            // on_end
            () => {
                this._drawing = false;
                if(_prev == null){
                    // no changes, pop previously pushed undo history state
                    this.undo_history.pop()
                }
            }
        )

        return true;
    }


    sam_paste_result(mask:Uint8Array, size:ImageSize, box?:Box) {
        const ctx:CanvasRenderingContext2D|null = this.ref.current!.getContext('2d')
        if(ctx == null)
            return;

        const x0: number = box?.x0 ?? 0
        const y0: number = box?.y0 ?? 0
        const x1: number = box?.x1 ?? size.width
        const y1: number = box?.y1 ?? size.height
        const w: number = x1 - x0
        const h: number = y1 - y0
    
        const canvasdata: ImageData = ctx.getImageData(x0, y0, w, h)
        const rgba: Uint8ClampedArray = canvasdata.data;
    

        //alpha blending
        for (let i:number = 0, p:number = 0; i < mask.length; i++, p += 4) {
            if(mask[i]!) {
                rgba[p]! += 255;
                rgba[p+1]! += 255;
                rgba[p+2]! += 255;
                rgba[p+3]! += 255;
            }
            // else transparent
        }
        ctx.putImageData(canvasdata, x0, y0)
    }

    _paste_cursor(
        ctx: CanvasRenderingContext2D,
        cursormask: Uint8Array, 
        box: Box, 
        color: [number,number,number,number],
    ) {
        const x0:number = Math.floor(box.x0)
        const y0:number = Math.floor(box.y0)
        const x1:number = Math.ceil(box.x1)
        const y1:number = Math.ceil(box.y1)

        const canvaswidth:number  = this.ref.current!.width;
        const canvasheight:number = this.ref.current!.height;
        const sx:number = Math.max(0, x0);
        const sy:number = Math.max(0, y0);
        const sw:number = Math.max(0, Math.min(canvaswidth, x1) - sx);
        const sh:number = Math.max(0, Math.min(canvasheight, y1) - sy);
        if (sw === 0 || sh === 0) 
            return;

        const canvasdata:ImageData = 
            ctx.getImageData(sx, sy, sw, sh);
        const rgba:Uint8ClampedArray = canvasdata.data;

        const cursormaskwidth:number = x1 - x0;
        // do not start at zero if close to border
        let iter:number = (sy - y0) * cursormaskwidth + (sx - x0)
        for (let row:number = 0; row < sh; row++) {
            for (let col:number = 0; col < sw; col++) {
                //const p:number = (col + row * canvaswidth) * 4;
                const p:number = (col + row * sw) * 4;

                if(cursormask[iter]!) {
                    rgba[p]!   = color[0];  // R
                    rgba[p+1]! = color[1];  // G
                    rgba[p+2]! = color[2];  // B
                    rgba[p+3]! = color[3];  // A
                }
                iter++;
            }
            // if close to left border
            iter += (sx - x0);
            // if close to right border
            if(x0 >= 0)
                iter += (cursormaskwidth - sw)
        }
        ctx.putImageData(canvasdata, sx, sy)
    }


    async _sam_mousedown(
        mousedown_event: MouseEvent, 
        ctx: CanvasRenderingContext2D,
    ): Promise<boolean> {
        ctx.strokeStyle = 'red';
        ctx.lineCap     = 'round';
        ctx.lineWidth   = 1.5 * (1.0 / this._px_per_pt());
        
        this._drawing = true;

        this._restore_cursor_patch(ctx)
        await this._push_undo()

        base.ui_util.start_drag(
            mousedown_event, 
            this.ref.current!, 
            this.props.$imagesize.value!,
            // on_move
            (start:Point, end:Point) => { 
                this._restore_cursor_patch(ctx)

                const w:number = (end.x - start.x)
                const h:number = (end.y - start.y)
                // constructor makes sure x0/y0 is in topleft corner
                const box_ = new base.boxes.Box(start.x, start.y, end.x, end.y)
                // add 1 pixel
                //const box:Box = 
                //    {x0:box_.x0-1, y0:box_.y0-1, x1:box_.x1+1, y1:box_.y1+1}
                const box:Box = {
                    x0: box_.x0 - ctx.lineWidth,
                    y0: box_.y0 - ctx.lineWidth,
                    x1: box_.x1 + ctx.lineWidth,
                    y1: box_.y1 + ctx.lineWidth,
                }
                this._save_cursor_patch_at_box(ctx, box)
                ctx.strokeRect(start.x, start.y, w, h)
            },
            // on_end
            (start:Point, end:Point) => { 
                this._drawing = false;
                this._restore_cursor_patch(ctx)

                const box = new base.boxes.Box(start.x, start.y, end.x, end.y)
                this.props.on_new_sam_box?.(box)
            }
        )

        return true;
    }

    /** The current display size (px) of one image unit (pt). */
    _px_per_pt() {
        const canvas_width:number = 
            this.ref.current?.getBoundingClientRect().width 
            // deno-lint-ignore no-window
            ?? window.innerWidth * 0.9;
        const pt_width:number  = this.props.$imagesize.value!.width;
        const px_per_pt:number = canvas_width / pt_width
        return px_per_pt
    }


    /** A patch of image data before drawing the cursor */
    _previous_patch?:{
        // left, top, width, height
        coords: [number,number,number,number],
        pixels: Uint8ClampedArray,
    } = undefined;

    /** Store a patch of image data before drawing the cursor */
    _save_cursor_patch_at_point(
        ctx:       CanvasRenderingContext2D, 
        p:         Point, 
        patchsize: number,
    ){
        //const patchsize:number = ctx.lineWidth*2+1;
        const box:Box = {
            x0: p.x - patchsize,
            y0: p.y - patchsize,
            x1: p.x + patchsize,
            y1: p.y + patchsize,
        }
        return this._save_cursor_patch_at_box(ctx, box)        
    }

    _save_cursor_patch_at_box(ctx:CanvasRenderingContext2D, box:Box) {
        // constructor makes sure x0/y0 is in top-left corner
        box = new base.boxes.Box( box.x0, box.y0, box.x1, box.y1 )
        const x0:number = Math.floor(box.x0)
        const y0:number = Math.floor(box.y0)
        const x1:number = Math.ceil(box.x1)
        const y1:number = Math.ceil(box.y1)

        const w:number = x1 - x0;
        const h:number = y1 - y0;
        
        const patch_coords:[number,number,number,number] = [x0, y0, w, h];
        const patchpixels:Uint8ClampedArray = 
            ctx.getImageData(...patch_coords).data;
        this._previous_patch = {
            coords: patch_coords,
            pixels: patchpixels,
        }
    }

    /** Restore a patch of image data before drawing the new cursor */
    _restore_cursor_patch(ctx:CanvasRenderingContext2D|null) {
        if(ctx == null){
            ctx = this.ref.current!.getContext('2d')
            if(ctx == null)
                return false;
        }
        if(this._previous_patch){
            const patchdata = new ImageData(
                new Uint8ClampedArray(this._previous_patch.pixels), 
                this._previous_patch.coords[2], 
                this._previous_patch.coords[3], 
            );
            ctx.putImageData(
                patchdata, 
                this._previous_patch.coords[0], 
                this._previous_patch.coords[1]
            )
        }
        this._previous_patch = undefined;
    }

    async _push_undo(): Promise<void> {
        const blob:Blob|Error = 
            await base.imagetools.canvas_to_blob(this.ref.current!)
        if(blob instanceof Blob)
            this.undo_history.push(blob);
        
        // limited to 10 undos to conserve memory
        if(this.undo_history.length > 10)
            this.undo_history.shift()
    }

}

//TODO: move to imagetools
async function paste_blob_onto_canvas(canvas:HTMLCanvasElement, blob:Blob){
    const imgbitmap:ImageBitmap = await self.createImageBitmap(blob)
    const ctx:CanvasRenderingContext2D|null = canvas.getContext('2d')
    if(ctx != null){
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(imgbitmap, 0, 0, canvas.width, canvas.height)
    }
}

/** Returns an array of points starting at a and ending at b, spaced by step */
function interpolate_points(a: Point, b: Point, step: number): Point[] {
    if (step <= 0) 
        return [b];
    const dx:number = b.x - a.x;
    const dy:number = b.y - a.y;
    const distance:number = Math.hypot(dx, dy);
    if (distance === 0) 
        return [b];
    const n:number = Math.ceil(distance / step);
    const result: Point[] = new Array(n + 1);
    for (let i:number = 0; i <= n; i++) {
        const t:number = i / n;
        result[i] = { x: a.x + dx * t, y: a.y + dy * t };
    }
    return result;
}


type SAM_Modal_State = {
    samversion: 'sam'|'sam3',
    state: 'download-required'|'downloading'|'initializing'|'instructions'|'error'
}


class SAM_Modal extends preact.Component {
    ref: preact.RefObject<HTMLDivElement> = preact.createRef()
    progress_ref: preact.RefObject<HTMLDivElement> = preact.createRef()

    $state:Signal<SAM_Modal_State> = new Signal({
        state: 'download-required',
        samversion: 'sam',
    })



    render(): JSX.Element {
        const state:SAM_Modal_State = this.$state.value;
        return <div class="ui modal" ref={this.ref}>
            <div class="header">
                Segment Anything
            </div>
            <div class="image content">
                <div class="ui small image">
                    <i class="massive magic icon"></i>
                </div>
                {
                    (state.state == 'download-required')?
                        this.#download_required_description(state.samversion) :
                    (state.state == 'downloading')?
                        this.#downloading_description() :
                    (state.state == 'initializing')?
                        this.#initializing_description() :
                    (state.state == 'instructions')?
                        this.#instructions_description(state.samversion) :
                    (state.state == 'error')?
                        this.#error_description() :
                        null
                }
            </div>
            <div class="actions">
                <button 
                    class = "ui black deny button" 
                    style = { this.#$cancel_visible.value } 
                    type  = "button"
                >
                    Cancel
                </button>
                <button 
                    class = "ui positive right labeled icon button" 
                    style = { this.#$OK_visible.value }
                    type  = "button"
                >
                    {/* Download */}
                    { this.#$OK_button_text }
                    <i class="angle right icon"></i>
                </button>
            </div>
        </div>
    }

    override componentWillUnmount(): void {
        this.close()
    }


    show_download_required(samversion:'sam'|'sam3'): Promise<boolean> {
        this.$state.value = {
            state: 'download-required',
            samversion,
        };

        const promise = new Promise(
            (resolve: (value:boolean) => void) => {
                $(this.ref.current).modal({
                    closable: true, 
                    onDeny:    () => resolve(false),
                    onApprove: () => {
                        resolve(true)
                        return false;
                    }
                }).modal('show');
            }
        )
        return promise;
    }

    show_downloading(percent:number = 0) {
        const already_active:boolean = this.$state.value.state == 'downloading'
        this.$state.value = {
            state:'downloading',
            samversion: this.$state.value.samversion
        };

        if(!already_active)
            $(this.ref.current).modal({
                closable: false, 
                onDeny:    () => false,
                onApprove: () => false,
            }).modal('show')


        if(percent == 0)
            $(this.progress_ref.current).progress('reset');
        else
            $(this.progress_ref.current).progress({percent, duration:0});
    }

    show_initializing() {
        this.$state.value = {
            state:'initializing',
            samversion: this.$state.value.samversion
        };;

        $(this.ref.current).modal({
            closable: false, 
            onDeny:    () => false,
            onApprove: () => false,
        }).modal('show')
    }

    show_instructions(samversion:'sam'|'sam3') {
        this.$state.value = {
            state:'instructions',
            samversion: samversion
        };;

        const promise = new Promise(
            (resolve: (value:boolean) => void) => {
                $(this.ref.current).modal({
                    closable: true, 
                    onDeny:    () => resolve(false),
                    onApprove: () => resolve(false),
                }).modal('show');
            }
        )
        return promise;
    }

    close() {
        $(this.ref.current).modal('hide')
    }


    #error_message:string = 'Error'

    show_error(message:string) {
        this.$state.value = {
            state:'error',
            samversion: this.$state.value.samversion
        };
        $(this.ref.current).modal({
            closable: true,
        }).modal('show')
        this.#error_message = message;
    }

    #error_description():JSX.Element {
        self.setTimeout(
            () => $(this.progress_ref.current).progress('set error'),
            500,
        )
        return <div class="description" style="width:100%">
            <p>{ this.#error_message }</p>
            <div 
                class = "ui progress error" 
                style = {{marginTop:"30px"}}
                ref = {this.progress_ref}
            >
                <div class="bar">
                    <div class="progress"></div>
                </div>
            </div>
        </div>
    }

    #download_required_description_sam():JSX.Element {
        return <div class="description">
            <p>Segment Anything is a foundation model by <a href="https://openaccess.thecvf.com/content/ICCV2023/papers/Kirillov_Segment_Anything_ICCV_2023_paper.pdf" target="_blank">Kirillov et al. (2023)</a> that can be used to accelerate cell annotation.</p>
        </div>
    }

    #download_required_description_sam3():JSX.Element {
        return <div class="description">
            <p>Segment Anything 3 is a foundation model by <a href="https://arxiv.org/abs/2511.16719" target="_blank">
                Carion et al. (2025)</a> that can be used to annotate and detect all cells in an image without additional retraining.
            </p>
        </div>
    }

    #download_required_description(samversion:'sam'|'sam3'): JSX.Element {
        if(samversion == 'sam')
            return this.#download_required_description_sam()
        else if(samversion == 'sam3')
            return this.#download_required_description_sam3()
        else
            return <div>INTERNAL ERROR</div>
    }
    

    #downloading_description():JSX.Element {
        return <div class="description" style="width:100%">
            <p>Downloading...</p>
            <div 
                class = "ui progress" 
                style = {{marginTop:"30px"}}
                ref   = {this.progress_ref}
            >
                <div class="bar">
                    <div class="progress"></div>
                </div>
            </div>
        </div>
    }

    #initializing_description(): JSX.Element {
        return <div 
            class = "description" 
            style = {{
                width:   '100%',
                display: 'flex',
                flexDirection: 'column'
            }}
            //style = "width: 100%;display: flex;flex-direction: column;"
        >
            Encoding image, this might take several seconds.
            <div style = {{
                display: 'flex',
                width:   '100%',
                justifyContent: 'center'
            }}>
                <i class="spinner huge loading icon" style="margin-top: 20px"></i>
            </div>
        </div>
    }

    #instructions_description_sam1(): JSX.Element {
        return <div 
            class = "description" 
            style = {{
                width:   '100%',
                display: 'flex',
                flexDirection: 'column'
            }}
        >
            Instructions:
            <div class="ui bulleted list">
                <div class="item">Drag to draw a box around a cell</div>
                <div class="item">Image area around the box will get encoded </div>
                <div class="item">Subsequent nearby boxes will be processed almost instantly</div>
            </div>
        </div>
    }

    #instructions_description_sam3(): JSX.Element {
        return <div 
            class = "description" 
            style = {{
                width:   '100%',
                display: 'flex',
                flexDirection: 'column'
            }}
        >
            Instructions:
            <div class="ui bulleted list">
                <div class="item">Drag to draw a box around a cell</div>
                <div class="item">All visually similar nearby cells will be detected</div>
                <div class="item">Use the 'Propagate' button to apply to the full image</div>
            </div>
        </div>
    }

    #instructions_description(samversion:'sam'|'sam3'): JSX.Element {
        if(samversion == 'sam3')
            return this.#instructions_description_sam3()
        else if(samversion == 'sam')
            return this.#instructions_description_sam1()
        else {
            console.log(`Error: unexpected sam version "${samversion}"`)
            return <div/>
        }
    }

    #$cancel_visible:Readonly<Signal<JSX.CSSProperties>> = signals.computed(
        () => { 
            return {
                display: base.ui_util.boolean_to_display_css(
                    this.$state.value.state == 'download-required'
                    || this.$state.value.state == 'error'
                )
            }
        }
    )

    #$OK_visible:Readonly<Signal<JSX.CSSProperties>> = signals.computed(
        () => { 
            return {
                display: base.ui_util.boolean_to_display_css(
                    this.$state.value.state == 'download-required'
                    || this.$state.value.state == 'instructions'
                )
            }
        }
    )

    #$OK_button_text: Readonly<Signal<string>> = signals.computed(
        () => {
            return (this.$state.value.state == 'download-required') 
                    ? 'Download' : 'Continue'
        }
    )
}
