// deno-lint-ignore-file jsx-boolean-value
import { JSX, preact, Signal, base } from '../dep.ts'
import type { CARROT_Settings } from '../lib/carrot_settings.ts'



export type LandingScreenProps = {
    $visible:        Signal<boolean>
    input_filetypes: string[]
    on_new_files:    (files: FileList|File[], settings?:CARROT_Settings) => Promise<unknown>|unknown
}


/** Full-window initial landing screen shown before any files are loaded. */
export class LandingScreen extends preact.Component<LandingScreenProps> {
    file_input_ref: preact.RefObject<HTMLInputElement> = preact.createRef()

    override render(props: LandingScreenProps): JSX.Element {
        const display: 'none' | 'flex' = props.$visible.value ? 'flex' : 'none'

        return <div
            id    = 'landing-screen'
            class = 'unselectable'
            style = {{
                position:       'fixed',
                inset:          0,
                zIndex:         100,
                background:     '#ffffff',
                display:        display,
                flexDirection:  'column',
                alignItems:     'center',
                justifyContent: 'center',
                paddingBottom:  '14vh',
            }}
        >
            <img
                src   = 'logo.svg'
                alt   = 'CARROT'
                style = {{ width: '360px', maxWidth: '80vw', height: 'auto' }}
            />

            <div style={{
                marginTop:     '0px',
                fontSize:      '1.1rem',
                color:         '#444444',
                letterSpacing: '0.02em',
            }}>
                {/* <b>C</b>ell <b>A</b>nd <b>R</b>ing <b>R</b>ec<b>O</b>gnition <b>T</b>ool */}
                Cell And Ring Recognition Tool
            </div>

            <div style={{
                marginTop: '60px',
                fontSize:  '1rem',
                color:     '#333333',
                textAlign: 'left',
            }}>
                <div style={{
                    fontWeight:   'bold',
                    marginBottom: '10px',
                    color:        '#555555',
                }}>
                    First steps:
                </div>
                <ul class='ui list' style={{ margin: 0 }}>
                    <li style={{ marginBottom: '8px' }}>
                        <a
                            onClick = { this.handle_load_examples }
                            style   = {{cursor:'pointer'}}
                        >
                            Load example images
                        </a>
                    </li>
                    <li>
                        Load your own images by dropping them into the browser
                        window or{' '}
                        <a
                            onClick = { this.handle_open_file_dialog }
                            style   = {{cursor:'pointer'}}
                        >
                            clicking here
                        </a>
                    </li>
                </ul>
            </div>

            <input
                ref      = { this.file_input_ref }
                type     = 'file'
                style    = 'display:none'
                accept   = { props.input_filetypes.join(',') }
                multiple = { true }
                onChange = { this.handle_file_input_change }
            />

            <ShowExampleImagesModal 
                ref             = {this.examples_modal} 
                on_image_select = {(f:File, s:CARROT_Settings) => this.props.on_new_files([f], s)} 
            />
        </div>
    }

    handle_load_examples = 
    (event: JSX.TargetedMouseEvent<HTMLAnchorElement>): void => {
        event.preventDefault()

        this.examples_modal.current?.show_modal()
    }

    handle_open_file_dialog = 
    (event: JSX.TargetedMouseEvent<HTMLAnchorElement>): void => {
        event.preventDefault()
        this.file_input_ref.current?.click()
    }

    handle_file_input_change = 
    async (event: JSX.TargetedEvent<HTMLInputElement>): Promise<void> => {
        const input: HTMLInputElement = event.currentTarget
        const files: FileList | File[] = input.files ?? []
        await this.props.on_new_files(files, /* settings= */ undefined)
        input.value = ''
    }

    examples_modal:preact.RefObject<ShowExampleImagesModal> = preact.createRef()
}



type ExampleImageItem = {
    title:     string
    meta:      Record<string, string>

    /** URL to thumbnail */
    thumbnail: string
    
    /** URL to full image, downloaded if user selects it */
    full_url:  string

    settings: CARROT_Settings
}

const EXAMPLE_IMAGES: ExampleImageItem[] = [
    {
        title:     'Quercus robur (Thin Section)',
        thumbnail: 'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/AS01_1.3__1.thumbnail.jpg',
        full_url:  'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/AS01_1.3__1.jpg',
        meta:  {
            "Author":     "Dr Giulia Resente",
            "Resolution": "2.2 px/μm",
            "Size":       "8000x4032 (55.0 MB)"
        },
        settings: {
            active_models : {
                cells:     'angiosperm-vessels',
                treerings: 'angiosperm-treerings',
            },
            micrometer_factor: 2.2,
            cells_enabled:     true,
            treerings_enabled: true,
        },
    },
    {
        title:     'Fagus sylvatica (Thin Section)',
        thumbnail: 'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/CA02S_3_2.thumbnail.jpg',
        full_url:  'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/NONEXISTING.jpg',
        meta:  {
            "Author":     "Dr Giulia Resente",
            "Resolution": "2.8 px/μm",
            "Size":       "14000x7032 (77.0 MB)"
        },
        settings: {
            active_models : {
                cells:     'angiosperm-vessels',
                treerings: 'angiosperm-treerings',
            },
            micrometer_factor: 2.8,
            cells_enabled:     true,
            treerings_enabled: true,
        },
    },
    {
        title:     'Quercus robur (Chalked Surface)',
        thumbnail: 'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/HHL03B-2.Tiff.thumbnail.jpg',
        full_url:  'https://huggingface.co/buckets/carrot-qwa/carrot-example-images/resolve/NONEXISTING.jpg',
        meta:  {
            "Author":     "Dr Frederik Märker",
            "Resolution": "0.41 px/μm",
            "Size":       "99999x9999 (999.0 MB)"
        },
        settings: {
            active_models : {
                cells:     'chalked-oak-vessels',
                treerings: 'chalked-oak-treerings',
            },
            micrometer_factor: 0.41,
            cells_enabled:     true,
            treerings_enabled: true,
        },
    },
]



class ShowExampleImagesModal extends preact.Component<{
    on_image_select: (f:File, s:CARROT_Settings) => void,
}> {
    render(): JSX.Element {
        return <>
        <div class="ui small modal" ref={this.ref}>
            <i class="close icon"></i>

            <div class="header">
                Example Images
            </div>
            <div class="image content">
                <div class="ui divided items">
                    {
                        EXAMPLE_IMAGES.map( (item, index) => 
                            <ExampleItem 
                                title     = {item.title}
                                url       = {item.thumbnail}
                                meta      = {item.meta}
                                on_select = {() => this.on_item_select(item)}
                                key       = {index}
                            />
                        )
                    }
                </div>
            </div>
        </div>
        <DownloadProgressModal ref = {this.progress_ref}/>
        </>
    }

    show_modal() {
        $(this.ref.current).modal({
            closable:  true, 
            onDeny:    () => false,
            onApprove: () => false,
        }).modal('show')
    }

    /** Called when user selects an example image to download */
    on_item_select = async (item:ExampleImageItem) => {
        const response:File|Error = 
            await base.util.fetch_with_progress(
                new URL(item.full_url), 
                ({received, total}) => {
                    this.progress_ref.current
                        ?.show_downloading(received * 100 / total!)
                })
        if(response instanceof Error) {
            this.progress_ref.current?.show_error('Download failed')
            return
        }
        // else
        this.progress_ref.current?.hide()
        this.props.on_image_select(response, item.settings)
    }

    ref:          preact.RefObject<HTMLDivElement>        = preact.createRef()
    progress_ref: preact.RefObject<DownloadProgressModal> = preact.createRef()
}


function ExampleItem(props:{
    title:     string,
    url:       string,
    meta:      Record<string,string>,
    on_select: () => void,
}): JSX.Element {
    return <div class="item">
        <div class = "image">
        <img src   = {props.url} />
        </div>
        <div class="content">
            <a class="header">{props.title}</a>
            <table class="ui very basic table">

            <tbody>
                {
                    Object.entries(props.meta).map( ([key, value], index) => {
                        return <tr key={index}>
                            <td class="meta">{key}:</td>
                            <td>{value}</td>        
                        </tr>
                    } )
                }
            </tbody>
            </table>
            <div class="extra">
                <div class="fluid ui primary button" onClick={props.on_select}>
                    Download
                </div>
            </div>
        </div>
    </div>
}


class DownloadProgressModal extends preact.Component {
    render(): JSX.Element {
        return <div class="ui small modal" ref={this.ref}>
            <div class="content">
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
        </div>
    }

    show_downloading(percent:number = 0) {
        // TODO: add info what we are downloading
        const already_active:boolean = $(this.ref.current).modal('is active')
        if(!already_active)
            $(this.ref.current).modal({
                closable:  false, 
                onDeny:    () => false,
                onApprove: () => false,
            }).modal('show')


        if(percent == 0)
            $(this.progress_ref.current).progress('reset');
        else
            $(this.progress_ref.current).progress({percent, duration:0});
    }

    show_error(message:string) {
        $(this.ref.current).modal({
            closable: true,
        }).modal('show')
        $(this.progress_ref.current).progress('set error')
    }

    hide() {
        $(this.ref.current).modal('hide')
    }


    ref:          preact.RefObject<HTMLDivElement> = preact.createRef()
    progress_ref: preact.RefObject<HTMLDivElement> = preact.createRef()
}

