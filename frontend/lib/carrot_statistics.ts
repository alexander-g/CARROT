
export type Point     = {x:number, y:number}
export type PointPair = [Point,Point]
export type ImageSize = {width:number, height:number}



export type CellInfo = {
    area:            number,
    box_xy:          [number,number,number,number],
    id:              number, 
    position_within: number|null, 
    year_index:      number,
}

export type TreeringInfo = {
    coordinates: PointPair[];
    year:        number;
}


export function format_cells_for_export(
    cells:             CellInfo[],
    years:             number[],
    imagesize:         ImageSize,
    px_per_um:         number,
    ignore_buffer_px:  number,
): File {
    const header:string[] = [
        'Year', 
        'X(px)',
        'Y(px)',
        'Lumen Area(px)', 
        'Lumen Area(um^2)',
        'Position within tree ring(0-100)',
        'Lumen Diameter(um)'
    ]

    let csv_text:string = header.join(', ')+'\n';
    cells = cells.sort( (c0:CellInfo, c1:CellInfo) => c0.year_index - c1.year_index )

    for(const i in cells){
        const cell:CellInfo = cells[i]!
        if(cell.year_index == -1)
            continue;
        
        if(box_distance_from_border(cell.box_xy, imagesize) < ignore_buffer_px)
            continue;
        
        const {area:cell_area_um2, diameter:cell_diameter_um} = 
            cell_area_diameter(cell, px_per_um);

        const celldata:string[] = [
            years[cell.year_index]?.toFixed(0) ?? '',
            box_center(cell.box_xy)[0].toFixed(0),
            box_center(cell.box_xy)[1].toFixed(0),
            cell.area.toFixed(1),
            cell_area_um2.toFixed(1),
            Number(cell.position_within).toFixed(1),
            cell_diameter_um.toFixed(1),
        ]

        //sanity check
        if(header.length != celldata.length){
            console.error('CSV data mismatch')
        }

        csv_text += celldata.join(', ')+'\n';
    }
    return new File([csv_text], 'cell_statistics.csv')
}



export function format_treering_statistics_for_export(
    treerings: TreeringInfo[],
    px_per_um: number,
    cellinfo?: CellInfo[],
): File {
    const header:string[] = [
        'Year', 
        'Mean Tree Ring Width(px)',
        'Mean Tree Ring Width(um)',
        'Tree Ring Area(px)',
        'Tree Ring Area(um^2)',
        ...(cellinfo
            ? [
                'Mean Lumen Area(um^2)',
                'Number of Vessels(n)',
                'Vessel Density(n/mm^2)',
                'Hydraulic Diameter(um) (Tyree and Zimmermann)',
                'Hydraulic Diameter(um) (Sperry et al)',
                'Hydraulic Conductivity(m^4/(MPa s))',
                'Specific Hydraulic Conductivity(kg / (m MPa s))',
                'Coefficient of Variation(%)'
            ] 
            : []),
    ];
    
    let csv_text:string =''
    csv_text += header.join(', ')+'\n';

    const px_per_um_sq:number = px_per_um**2;
    for(const treering_index in treerings){
        const treering:TreeringInfo = treerings[treering_index]!

        const width_px:number = compute_treering_width(treering.coordinates)
        const area_px2:number = compute_treering_area(treering.coordinates);
        const width_um:number = width_px / px_per_um
        const area_um2:number = area_px2 / px_per_um_sq
        const area_mm2:number = area_um2 / 1000**2;

        const ring_data:string[] = [
            treering.year.toFixed(0),
            width_px.toFixed(2),
            width_um.toFixed(2),
            area_px2.toFixed(2), 
            area_um2.toFixed(2),
        ]
        
        if(cellinfo) {
            let n_cells_in_this_treering: number = 0
            let cell_lumen_area_sum:      number = 0
            let cell_diameter_um4_sum:    number = 0
            let cell_diameter_um5_sum:    number = 0
            let cell_diameter_m4_sum:     number = 0
            const cell_diameters: number[] = []
            for(const cell of cellinfo ?? []) {
                if(cell.year_index == Number(treering_index)) {
                    n_cells_in_this_treering++;
                    const {area, diameter} = cell_area_diameter(cell, px_per_um);
                    cell_lumen_area_sum   += area;
                    cell_diameter_um4_sum += diameter**4;
                    cell_diameter_um5_sum += diameter**5;
                    cell_diameter_m4_sum  += (diameter / 10**6) ** 4
                    cell_diameters.push(diameter)
                }
            }
            const cell_lumen_area_mean:number = 
                cell_lumen_area_sum / n_cells_in_this_treering;
            
            const {mean: cell_diameter_mean, std: cell_diameter_sd} = 
                mean_std(cell_diameters)


            const vessel_density_n_mm2:number = n_cells_in_this_treering / area_mm2;
            const hydraulic_diameter_TZ:number = 
                (cell_diameter_um4_sum / n_cells_in_this_treering) ** 0.25
            const hydraulic_diameter_S:number = 
                (cell_diameter_um5_sum / cell_diameter_um4_sum)


            
            const ni_water_viscosity:number = 1.002*10**-9 ;     // MPa s
            const rho_water_density:number = 998.2               // (kg/m^3)
            // m⁴ MPa⁻¹ s⁻¹
            const hydraulic_conductivity:number = 
                (Math.PI * cell_diameter_m4_sum) / (128 * ni_water_viscosity)
            // kg m⁻¹ MPa⁻¹ s⁻¹
            const specific_hydraulic_conductivity:number = 
                Math.PI * rho_water_density 
                / (128 * ni_water_viscosity * (area_um2 / 10**12) ) 
                * cell_diameter_m4_sum 
            const coefficient_of_variation:number = 
                cell_diameter_sd / cell_diameter_mean * 100
            
            ring_data.push(
                cell_lumen_area_mean.toFixed(2),
                n_cells_in_this_treering.toFixed(0),
                vessel_density_n_mm2.toFixed(2),
                hydraulic_diameter_TZ.toFixed(2),
                hydraulic_diameter_S.toFixed(2),
                hydraulic_conductivity.toExponential(4),
                specific_hydraulic_conductivity.toFixed(3),
                coefficient_of_variation.toFixed(1),
            );
        }



         //sanity check
         if(header.length != ring_data.length){
            console.error('CSV data length mismatch:', header, ring_data)
        }
        csv_text += ring_data.join(', ')+'\n';
    }
    return new File([csv_text], 'tree_ring_statistics.csv')
}

export function compute_treering_width(treering_points: PointPair[]): number {
    if(treering_points.length === 0)
        return 0

    const sum:number = treering_points
        .map( (x:PointPair) => distance(x[0],x[1]) )
        .reduce( (a:number,b:number) => a+b );
    const width:number = (sum / treering_points.length)
    return width;
}

/** Compute the area of the polygon defined by treering border points */
export function compute_treering_area(treering_points: PointPair[]): number {
    let total_area:number = 0.0;
    for(let i:number = 0; i < treering_points.length-1; i++){
        const triangle0: [Point, Point, Point] = [
            treering_points[i]![0],
            treering_points[i+1]![0],
            treering_points[i]![1],
        ]
        const triangle1: [Point, Point, Point] = [
            treering_points[i]![1],
            treering_points[i+1]![1],
            treering_points[i+1]![0],
        ]
        
        total_area += compute_triangle_area(triangle0);
        total_area += compute_triangle_area(triangle1);
    }
    return total_area;
}


function compute_triangle_area(triangle:[Point,Point,Point]): number {
    const [A, B, C] = triangle;
    return Math.abs(
        (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y)) / 2
    );
}


function cell_area_diameter(cell:CellInfo, px_per_um:number) {
    const cell_area_um2:number = (cell.area / (px_per_um ** 2));
    const cell_diameter_um:number = 2* Math.sqrt(cell_area_um2 / Math.PI)
    return {area:cell_area_um2, diameter:cell_diameter_um}
}

function box_distance_from_border(
    box_xy:    [number,number,number,number], 
    imagesize: ImageSize
): number {
    const {width:W, height:H} = imagesize;
    return Math.min(...box_xy, H-box_xy[3], W-box_xy[2]);
}

function box_center(box: [number,number,number,number]): [number,number]{
    return [ (box[2]+box[0])/2, (box[3]+box[1])/2 ]
}



/** Euclidean distance */
export function distance(a:Point, b:Point): number {
    return Math.sqrt( (a.x - b.x)**2 + (a.y - b.y)**2 )
}

function mean_std(values:number[]): {mean:number, std:number} {
    if(values.length === 0) 
        return {mean: 0, std: 0}
    
    const mean:number = values.reduce((sum, value) => sum + value, 0) / values.length;
  
    let squared_differences:number = 0;
    for (let i:number = 0; i < values.length; i++)
        squared_differences += (values[i]! - mean) ** 2;
  
    const std:number = Math.sqrt(squared_differences / values.length)
    return {mean, std}
}
