import Foundation
import CoreGraphics
import ImageIO

func diagramPDF(from png: Data) throws -> Data {
    let result = NSMutableData()
    guard let source = CGImageSourceCreateWithData(png as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let consumer = CGDataConsumer(data: result as CFMutableData) else {
        throw CompileError(message: "Could not decode the rendered diagram.")
    }
    let scale = min(0.5, 1200.0 / Double(max(image.width, image.height)))
    var page = CGRect(x: 0, y: 0, width: Double(image.width) * scale, height: Double(image.height) * scale)
    guard let context = CGContext(consumer: consumer, mediaBox: &page, nil) else {
        throw CompileError(message: "Could not create the diagram PDF.")
    }
    context.beginPDFPage(nil)
    context.draw(image, in: page)
    context.endPDFPage()
    context.closePDF()
    return result as Data
}
