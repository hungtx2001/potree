export class CSVExporter {
  static toString(points) {
    let string = '';

    let attributes = Object.keys(points.data)
      .filter(a => a !== 'normal')
      .sort((a, b) => {
        if ( a === 'position' ) return -1;
        if ( b === 'position' ) return 1;
        if ( a === 'rgba' ) return -1;
        if ( b === 'rgba' ) return 1;
      });

    let headerValues = [];
    const skipFields = ["intensity", "return number", "number of returns", "source id", "gpsTime"];

    for ( let attribute of attributes ) {
      let itemSize = points.data[attribute].length / points.numPoints;

      if ( attribute === 'position' ) {
        headerValues = headerValues.concat(['x', 'y', 'z']);
      } else if ( attribute === 'rgba' ) {
        headerValues = headerValues.concat(['r', 'g', 'b', 'a']);
      } else if ( itemSize > 1 ) {
        for ( let i = 0; i < itemSize; i++ ) {
          headerValues.push(`${attribute}_${i}`);
        }
      } else if ( skipFields.indexOf(attribute) === -1 ) {
        headerValues.push(attribute);
      }
    }
    string = headerValues.join(',') + '\n';

    const unitScale = typeof window !== 'undefined' && window.viewer && window.viewer.lengthUnit && window.viewer.lengthUnitDisplay
      ? (window.viewer.lengthUnitDisplay.unitspermeter / window.viewer.lengthUnit.unitspermeter)
      : 1;

    for ( let i = 0; i < points.numPoints; i++ ) {
      let values = [];

      for ( let attribute of attributes ) {
        if ( skipFields.indexOf(attribute) !== -1 ) continue;
        let itemSize = points.data[attribute].length / points.numPoints;
        let value = points.data[attribute]
          .subarray(itemSize * i, itemSize * i + itemSize)
          .join(', ');
        if ( attribute === 'mileage' ) {
          value = Number(value) * unitScale;
        }
        values.push(value);
      }

      string += values.join(',') + '\n';
    }

    return string;
  }
}
