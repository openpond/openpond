// Runs inside the user's interpreter. Optional scientific packages are never
// imported on startup. Only raster PNGs and bounded text leave the process.
export const displaySupport = String.raw`
    import io
    modules = sys.modules
    def exact(value, module, name):
        return kind_of(value) is getattr(modules.get(module), name, None)

    def scientific(value):
        if exact(value,"numpy","ndarray") and value.dtype.kind in "biufc":
            return "ndarray", str(value.shape)+" "+str(value.dtype), str(value.flat[:12])
        if exact(value,"torch","Tensor"):
            preview = "Device: "+str(value.device)
            if value.device.type == "cpu" and value.is_contiguous() and not value.is_quantized:
                preview = str(value.detach().view(-1)[:12].tolist())
            return "Tensor", str(tuple(value.shape))+" "+str(value.dtype), preview
        if exact(value,"pandas","DataFrame"):
            sample = value.iloc[:5,:6]
            def cell(item):
                if kind_of(item) in (truth,real,string) or item is None:
                    return text(item)[:30]
                if kind_of(item) is integer:
                    return summary(item)[1]
                return "…"
            lines = [" | ".join(cell(c) for c in sample.columns)]
            lines.extend(" | ".join(cell(c) for c in row) for row in sample.itertuples(index=False,name=None))
            return "DataFrame", str(value.shape), "\n".join(lines)

    def display(image):
        stream = io.BytesIO()
        if exact(image,"matplotlib.figure","Figure"):
            width,height = image.get_size_inches()
            image.savefig(stream,format="png",dpi=min(100,1200/max(width,height)))
        elif "PIL.Image" in modules and isinstance(image,modules["PIL.Image"].Image):
            copy = image.copy()
            copy.thumbnail((1200,900))
            copy.convert("RGBA").save(stream,format="PNG")
        else:
            raise TypeError("Expected a Matplotlib figure or Pillow image.")
        if stream.tell()>1000000:
            raise ValueError("Image exceeds 1 MB. Resize it before displaying.")
        emit("\x1b]1337;OpenPond;python_image;sequence=0;png="+base64.b64encode(stream.getvalue()).decode("ascii")+"\x07")
        flush()

    class Prompt:
        def __str__(self):
            try:
                pyplot = modules.get("matplotlib.pyplot")
                if pyplot and pyplot.get_fignums():
                    figure = pyplot.gcf()
                    if figure.stale:
                        display(figure)
                        figure.stale = False
            except Exception as error:
                print("Plot preview:", error)
            return prompt
    namespace["display"] = display
`;
