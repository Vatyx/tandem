extends Line2D

## A segment breaks at this multiple of its original length.
@export_range(1.05, 4.0, 0.05) var snap_ratio := 1.65
