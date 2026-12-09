import SceneKit
import UIKit

/// The terrain around the browse map's view as a 3D mesh, from the same SRTM15+ elevation grid as the
/// website and Android (relief.i16: 2160 by 1080 heights in metres, 6 per degree, north row first).
/// A drag rotates it and a pinch zooms it.
final class Terrain3DViewController: UIViewController {
    nonisolated private static let columns = 141, rows = 105
    private let scene = SCNScene()
    private let yawNode = SCNNode(), tiltNode = SCNNode(), cameraNode = SCNNode()
    private var yaw: Float = 0, tilt: Float = 36, distance: Float = 3
    private var startYaw: Float = 0, startTilt: Float = 0, startDistance: Float = 3

    init(geometry: SCNGeometry) {
        super.init(nibName: nil, bundle: nil)
        title = "3D terrain · SRTM15+"
        scene.rootNode.addChildNode(SCNNode(geometry: geometry))
        let camera = SCNCamera()
        camera.fieldOfView = 44
        camera.zNear = 0.05
        camera.zFar = 20
        cameraNode.camera = camera
        scene.rootNode.addChildNode(yawNode)
        yawNode.addChildNode(tiltNode)
        tiltNode.addChildNode(cameraNode)
        place()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        let view3D = SCNView(frame: view.bounds)
        view3D.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view3D.scene = scene
        view3D.pointOfView = cameraNode
        view3D.backgroundColor = UIColor(red: 0.90, green: 0.94, blue: 0.94, alpha: 1)
        view3D.antialiasingMode = .multisampling4X
        view3D.isAccessibilityElement = true
        view3D.accessibilityLabel = "Regional terrain. Drag to rotate and pinch to zoom."
        view3D.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))))
        view3D.addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:))))
        view.addSubview(view3D)
    }

    // The camera circles the mesh: it turns by yaw around the vertical axis, looks down at the tilt,
    // and stands the distance away from the middle.
    private func place() {
        yawNode.eulerAngles = SCNVector3(0, -yaw * .pi / 180, 0)
        tiltNode.eulerAngles = SCNVector3(-tilt * .pi / 180, 0, 0)
        cameraNode.position = SCNVector3(0, 0, distance)
    }

    @objc private func dragged(_ pan: UIPanGestureRecognizer) {
        if pan.state == .began { (startYaw, startTilt) = (yaw, tilt) }
        let moved = pan.translation(in: pan.view)
        yaw = startYaw + Float(moved.x) * 0.5
        tilt = max(5, min(85, startTilt + Float(moved.y) * 0.4))
        place()
    }

    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        if pinch.state == .began { startDistance = distance }
        distance = max(0.65, min(6, startDistance / Float(max(pinch.scale, 0.01))))
        place()
    }

    /// Builds the mesh around a view centred on a point and some degrees of longitude wide.
    nonisolated static func mesh(longitude: Double, latitude: Double, degrees: Double) throws -> SCNGeometry {
        let file = Bundle.main.bundleURL.appendingPathComponent("relief.i16")
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        guard data.count == 2160 * 1080 * 2 else { throw StudyError("The app is missing its elevation grid.") }
        // The grid is little-endian, as iOS devices are.
        var grid = [Int16](repeating: 0, count: 2160 * 1080)
        _ = grid.withUnsafeMutableBytes { data.copyBytes(to: $0) }
        func height(_ x: Double, _ y: Double) -> Double {
            var column = Int(floor(x))
            let dx = x - Double(column)
            column = ((column % 2160) + 2160) % 2160
            let next = (column + 1) % 2160
            let y = max(0, min(1079, y))
            let top = Int(y), bottom = min(1079, top + 1), dy = y - Double(top)
            let a = Double(grid[top * 2160 + column]) * (1 - dx) + Double(grid[top * 2160 + next]) * dx
            let b = Double(grid[bottom * 2160 + column]) * (1 - dx) + Double(grid[bottom * 2160 + next]) * dx
            return a + (b - a) * dy
        }
        let table = TerrainTable.shared
        let frame = table.frame(latitude: latitude, degrees: degrees)
        var vertices: [SCNVector3] = [], colours: [Float] = [], triangles: [UInt16] = []
        vertices.reserveCapacity(rows * columns)
        for row in 0..<rows {
            for column in 0..<columns {
                let x = Double(column) / Double(columns - 1) - 0.5, z = Double(row) / Double(rows - 1)
                let gx = (longitude + x * frame.width + 180) * 6 - 0.5, gy = (90 - frame.north + frame.depth * z) * 6 - 0.5
                let h = height(gx, gy)
                vertices.append(SCNVector3(Float(2 * x), Float(max(0, h) * frame.heightScale), Float((z - 0.5) * frame.length)))
                // Slopes facing the north-west light are lighter, as on Android and the website.
                let light = CGFloat(max(0.7, min(1.14, 1 + (height(gx - 1, gy - 1) - h) / 4800)))
                let colour = table.meshColour(h)
                colours += [Float(min(1, colour.r * light)), Float(min(1, colour.g * light)), Float(min(1, colour.b * light)), 1]
                if column + 1 < columns && row + 1 < rows {
                    let i = UInt16(row * columns + column), below = i + UInt16(columns)
                    triangles += [i, below, i + 1, i + 1, below, below + 1]
                }
            }
        }
        let colourData = colours.withUnsafeBufferPointer { Data(buffer: $0) }
        let colourSource = SCNGeometrySource(data: colourData, semantic: .color, vectorCount: vertices.count,
                                             usesFloatComponents: true, componentsPerVector: 4,
                                             bytesPerComponent: MemoryLayout<Float>.size, dataOffset: 0,
                                             dataStride: 4 * MemoryLayout<Float>.size)
        let geometry = SCNGeometry(sources: [SCNGeometrySource(vertices: vertices), colourSource],
                                   elements: [SCNGeometryElement(indices: triangles, primitiveType: .triangles)])
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.isDoubleSided = true
        geometry.materials = [material]
        return geometry
    }
}
